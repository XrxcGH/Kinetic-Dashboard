// Code & Deploy, Simulator tab (FTC-SIM-SPEC §5.1, FS6): Run in simulator runs this project's own OpModes on this laptop.
// It builds with the project's Gradle and the Build tab's Java and offline settings (the output shows in the Output
// card), starts Kinetic's simulator, connects to it, and opens the Drive Station.  Before running it lists the files that
// use what the simulator does not run yet (a notice that can be dismissed), and it says when the project needs the
// library update or the simulator setup first.  The setup form itself is its own card (SimSetupCard, shown below this
// card by BuildDeployCard while the setup is open).
import { useEffect } from 'react';
import { DEFAULT_PORT } from '@shared/protocol';
import { openExternal } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { vocab } from '../../lib/vocab';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';
import { notify } from '../../components/toast';
import { updateLibraryInProject } from '../../shell/update/libraryCheck';
import { useCode } from './codeStore';
import { runButton } from './simRunModel';
import { checkSimProject, readSimStatus, runInSimulator, stopSimulator, useSimPhase, useSimRun } from './simRunStore';
import { AsyncButton, useBuildOptions, type Ctx } from './shared';

export function SimTab({ ctx, active, setupOpen, onSetup }: { ctx: Ctx; active: boolean; setupOpen: boolean; onSetup(open: boolean): void }) {
  const opts = useBuildOptions(ctx);
  const phase = useSimPhase();
  const check = useSimRun((s) => (s.dir === ctx.dir ? s.check : null));
  const checking = useSimRun((s) => s.checking);
  const status = useSimRun((s) => s.status);
  const dismissed = useSimRun((s) => s.dismissedReport);
  const jobRunning = useCode((s) => s.status === 'running' || s.pipelineRunning);

  // check the project when the tab opens, when the folder changes, and on Refresh (the project info reloads)
  useEffect(() => {
    if (!active) return;
    void readSimStatus();
    if (ctx.dir && ctx.info?.isFtcProject) void checkSimProject(ctx.dir);
  }, [active, ctx.dir, ctx.info]);

  const ftc = status?.state === 'running' ? status.ftc : undefined;
  const button = runButton(phase);
  const ready = phase === 'running' && ftc?.port != null;
  const whyNot = !ctx.dir
    ? 'Choose a project folder first (Project card, Folder tab)'
    : !ctx.info?.isFtcProject
      ? 'Choose an FTC project first (Project card, Folder tab)'
      : !ctx.info.hasKinetic || check?.gradle === 'missing'
        ? 'Install Kinetic into this project first (Project card)'
        : check?.gradle === 'old'
          ? 'Update Kinetic in this project first'
          : check?.desktopError
            ? check.desktopError
            : !opts.jdk
              ? 'Install JDK 17 first, then press Refresh'
              : jobRunning
                ? 'Wait for the job in the Output card to finish'
                : undefined;

  const update = async () => {
    if (await updateLibraryInProject(ctx.dir)) {
      ctx.reload();
      await checkSimProject(ctx.dir);
    }
  };
  const run = () => runInSimulator({ dir: ctx.dir, jdk: opts.jdk || undefined, offline: opts.offline });
  const runKey = status?.startedAt != null ? String(status.startedAt) : 'before';
  const report = check?.unsupported ?? [];
  const showReport = report.length > 0 && dismissed !== runKey;

  return (
    <>
      <p className="hint">
        Runs this project’s own {vocab('opModes')} on this laptop, with no robot. Kinetic builds the code with the project’s Gradle (the Java and offline settings
        are on the Build tab), starts a simulated robot, connects to it, and opens the Drive Station.
      </p>

      {check?.gradle === 'old' && (
        <Callout kind="warn">
          <strong>This project’s kinetic.gradle has no simulator tasks yet.</strong> Update Kinetic in this project, which also updates its robot
          library.
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <AsyncButton className="btn" onClick={update}>
              <Icon name="download" /> Update Kinetic in this project
            </AsyncButton>
          </div>
        </Callout>
      )}
      {check?.gradle === 'ok' && check.libraryMismatch && (
        <Callout kind="warn">
          {check.libraryMismatch}
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <AsyncButton className="btn" onClick={update}>
              <Icon name="download" /> Update Kinetic in this project
            </AsyncButton>
          </div>
        </Callout>
      )}
      {check?.desktopError && <Callout kind="err">{check.desktopError}</Callout>}

      <div className="cd-options">
        <div className="sim-state" role="status" aria-live="polite">
          {phase === 'running' ? (
            <span className="badge ok">● Simulator running</span>
          ) : phase === 'starting' || phase === 'building' ? (
            <span className="badge info">
              <span className="spinner" aria-hidden /> {phase === 'building' ? 'Building for the simulator' : 'Starting the simulator'}
            </span>
          ) : phase === 'other' ? (
            <span className="badge warn">The 3D Field’s sim command is running</span>
          ) : (
            <span className="badge off">Not running</span>
          )}
          {checking && <span className="hint">Checking the project…</span>}
        </div>
        <span className="spacer" />
        {phase === 'running' || phase === 'other' || (phase === 'starting' && status?.state === 'running') ? (
          <AsyncButton className="btn stop cd-big-btn" onClick={stopSimulator} title="Stop the simulator and everything it started">
            <Icon name="stop" /> Stop simulator
          </AsyncButton>
        ) : (
          <button
            className="btn go cd-big-btn"
            onClick={() => void run()}
            disabled={button.busy || !!whyNot}
            aria-busy={button.busy}
            title={whyNot ?? 'Build this project for the simulator and run it on this laptop'}
          >
            <Icon name="play" /> {button.label}
          </button>
        )}
      </div>
      {whyNot && phase === 'idle' && <p className="cd-field-note">{whyNot}.</p>}

      {ready && ftc && (
        <div className="sim-run fade-in">
          <p>
            The simulated robot answers on port {ftc.port}
            {ftc.port !== DEFAULT_PORT ? ` (${DEFAULT_PORT} was in use)` : ''} with {ftc.opModes.length} {ftc.opModes.length === 1 ? vocab('opMode') : vocab('opModes')}. To drive with a
            controller, open the Drive Station, choose Controller in the gamepad panel, and press Enable.
          </p>
          <div className="cd-actions">
            <button className="btn" onClick={() => navigate('driver')}>
              <Icon name="play" size={15} /> Open the Drive Station
            </button>
            {ftc.webPort != null && (
              <button
                className="btn"
                onClick={() => openExternal(`http://localhost:${ftc.webPort}/dash`, (e) => notify(String(e), 'err'))}
                title={`${vocab('program')} Dashboard, if the project uses it: http://localhost:${ftc.webPort}/dash`}
              >
                <Icon name="external" size={15} /> {vocab('program')} Dashboard
              </button>
            )}
          </div>
        </div>
      )}
      {ftc && ftc.errors.length > 0 && (
        <Callout kind="err" role="alert">
          <strong>Errors in this run</strong>
          <ul className="sim-list">
            {ftc.errors.map((e, i) => (
              <li key={i}>
                {e.opMode ? <span className="mono">{e.opMode}: </span> : null}
                {e.message}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {ftc && ftc.notices.length > 0 && (
        <details className="sim-notices">
          <summary>
            Notices from the simulator ({ftc.notices.length})
          </summary>
          <ul className="sim-list">
            {ftc.notices.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      )}

      {showReport && (
        <Callout kind={report.some((f) => f.kind === 'unsupported') ? 'warn' : 'info'}>
          <strong>Code the simulator does not run yet</strong>
          <ul className="sim-list">
            {report.map((f) => (
              <li key={f.path}>
                <span className="mono">{f.path}</span>: {f.uses.map((u) => u.reason).join(' ')}
              </li>
            ))}
          </ul>
          <p className="hint">{vocab('opModes')} in other files run as usual.</p>
          <div className="cd-actions">
            <button className="btn small" onClick={() => useSimRun.setState({ dismissedReport: runKey })}>
              <Icon name="check" size={14} /> Got it
            </button>
          </div>
        </Callout>
      )}

      {check && check.gradle === 'ok' && !check.simFile ? (
        <Callout kind="info" icon="robot">
          <strong>Set up the simulated robot first.</strong> Without it the {vocab('opModes')} run, but nothing moves: the simulator needs the robot
          configuration and the drivetrain’s size and motors.
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={() => onSetup(!setupOpen)} aria-expanded={setupOpen}>
              <Icon name="robot" /> {setupOpen ? 'Hide the setup' : 'Set up the simulated robot'}
            </button>
          </div>
        </Callout>
      ) : check?.simFile ? (
        <div className="cd-actions">
          <button className="btn small" onClick={() => onSetup(!setupOpen)} aria-expanded={setupOpen}>
            <Icon name="pencil" size={14} /> {setupOpen ? 'Hide the simulated robot' : 'Edit the simulated robot'}
          </button>
        </div>
      ) : null}
    </>
  );
}
