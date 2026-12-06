// The Vision page's Limelight card (VISION-TOOLS-SPEC §4.5; item 7c plan S13): status (temperature, CPU, fps, and the
// pipeline), the pipeline list from pipeline-atindex with Switch (practice only, confirmed first), Capture snapshot,
// the live results table, and links to the Limelight web pages the robot forwards.  Every request goes through the
// robot's Limelight proxy (limelightApi.ts); while competition mode is on the card says the proxy is off and sends
// nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { robotHttpUrl, robotRequestsBlocked, useRobot } from '../../robot/store';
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

const fmt = (v: number | null | undefined, digits = 1, unit = '') => (v == null ? '–' : `${v.toFixed(digits)}${unit}`);

export default function LimelightCard() {
  const host = useRobot((s) => s.host);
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

  const switchTo = async (p: LimelightPipeline) => {
    const ok = await askConfirm({
      title: `Switch the Limelight to pipeline ${p.index}?`,
      message: (
        <>
          Practice only. The Limelight switches to pipeline {p.index}
          {p.desc ? ` (${p.desc})` : ''} now. Robot code may switch it back.
        </>
      ),
      okLabel: 'Switch',
      focusCancel: true,
    });
    if (!ok) return;
    setBusy('switch');
    const a = await client().post('pipeline-switch', { index: p.index });
    setBusy(null);
    if (a.ok) notify(`The Limelight switched to pipeline ${p.index}.`, 'ok');
    else notify(a.message, 'err');
    refreshStatus();
  };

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
    body = (
      <div className="vp-ll">
        <div className="vp-ll-block" data-ll="status">
          <div className="sp-stats dense">
            <Stat label="Temperature" title="The Limelight’s temperature">
              {fmt(status.temp, 1, ' °C')}
            </Stat>
            <Stat label="CPU" title="The Limelight’s CPU use">
              {fmt(status.cpu, 0, ' %')}
            </Stat>
            <Stat label="FPS" title="Frames the pipeline processes each second">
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
            {pipes == null ? (
              <InlineState kind="waiting" title="Reading the pipelines" hint="One at a time, through the robot." />
            ) : !pipes.ok ? (
              <InlineState kind="error" title="No pipeline list" hint={pipes.message} />
            ) : (
              <ul className="vp-pipes">
                {pipes.data.map((p) => {
                  const isActive = p.index === activeIndex;
                  return (
                    <li key={p.index} className={`vp-pipe ${isActive ? 'active' : ''}`}>
                      <span className="vp-pipe-index mono">{p.index}</span>
                      <span className="vp-pipe-text">
                        <span className="vp-pipe-desc">{p.desc || `Pipeline ${p.index}`}</span>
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
                {results.robotPose && (
                  <p className="hint vp-ll-note">
                    Robot pose from the Limelight: x {results.robotPose.xIn.toFixed(1)} in, y {results.robotPose.yIn.toFixed(1)} in, heading{' '}
                    {results.robotPose.headingDeg.toFixed(1)}°
                  </p>
                )}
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
            onClick={() => openExternal(`http://${host}:${WEB_UI_PORT}`, (e) => notify(String(e), 'err'))}
            title="The Limelight’s own settings pages, forwarded by the robot, in your browser"
          >
            <Icon name="external" size={15} /> Limelight web pages
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => openExternal(`http://${host}:${STREAM_PORT}`, (e) => notify(String(e), 'err'))}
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
      {body}
    </PanelCard>
  );
}
