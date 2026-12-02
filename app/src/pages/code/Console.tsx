// Live console for builds, installs, and clones: a rounded terminal card with colored lines, smooth auto-scroll,
// a result pill, and the elapsed time.  StepList shows the Build & Deploy pipeline as a timeline.
import { useEffect, useRef, useState } from 'react';
import { notify } from '../../components/toast';
import { cancelJob, clearConsole, useCode } from './codeStore';
import { firstErrors, formatElapsed, gradleDuration } from './logic';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function JobBadge() {
  const { status, title, lines } = useCode();
  const isBuild = title === 'Build';
  if (status === 'idle') return <span className="badge off">○ Idle</span>;
  if (status === 'running')
    return (
      <span className="badge info">
        <span className="spinner" aria-hidden /> {title} running…
      </span>
    );
  if (status === 'cancelled') return <span className="badge warn">■ {title} canceled</span>;
  if (status === 'ok') {
    const d = isBuild ? gradleDuration(lines.map((l) => l.text)) : null;
    return <span className="badge ok pop-in">✓ {isBuild ? 'Build successful' : `${title} succeeded`}{d ? ` in ${d}` : ''}</span>;
  }
  return <span className="badge err pop-in shake">✕ {isBuild ? 'Build failed' : `${title} failed`}</span>;
}

export function Console({ height }: { height?: string }) {
  const { lines, status, startedAt, endedAt, title } = useCode();
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const now = useNow(status === 'running');

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const onScroll = () => {
    const el = box.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  const elapsed = startedAt ? (endedAt ?? now) - startedAt : 0;
  const errors = status === 'fail' ? firstErrors(lines.map((l) => l.text)) : [];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.text).join('\n'));
      notify('Console text copied.', 'ok');
    } catch {
      notify('Could not copy the console text.', 'err');
    }
  };

  return (
    <div className="cd-term-wrap">
      <div className={`cd-term ${status === 'running' ? 'running' : status === 'fail' ? 'fail' : ''}`}>
        <div className="cd-console-head">
          <span className="cd-console-title">
            <Icon name="terminal" />
            Output
          </span>
          <span aria-live="polite" role="status" className="cd-console-status">
            <JobBadge />
            {startedAt != null && (
              <span className="mono cd-elapsed" title="Elapsed time">
                <Icon name="clock" size={14} />
                {formatElapsed(elapsed)}
              </span>
            )}
          </span>
          <span className="spacer" />
          {status === 'running' && (
            <button className="btn stop small" onClick={() => void cancelJob()} aria-label={`Cancel ${title}`} title="Stop the running job">
              <Icon name="stop" size={12} /> Cancel
            </button>
          )}
          <button className="btn ghost small" onClick={copy} disabled={!lines.length} aria-label="Copy the console text" title="Copy all the output">
            <Icon name="copy" size={14} /> Copy
          </button>
          <button
            className="btn ghost small"
            onClick={clearConsole}
            disabled={status === 'running' || !lines.length}
            aria-label="Clear the console"
            title="Clear the output"
          >
            <Icon name="trash" size={14} /> Clear
          </button>
        </div>
        <div
          ref={box}
          className="cd-console"
          style={height ? { height } : undefined}
          onScroll={onScroll}
          tabIndex={0}
          role="log"
          aria-label={`${title || 'Job'} output`}
        >
          {lines.length === 0 ? (
            <div className="cl-empty">
              <Icon name="terminal" size={22} />
              <strong>No output yet</strong>
              <span>The output of builds, installs, and clones appears here, line by line.</span>
            </div>
          ) : (
            lines.map((l) => (
              <div key={l.n} className={`cl cl-${l.kind}`}>
                {l.text || ' '}
              </div>
            ))
          )}
        </div>
      </div>
      {errors.length > 0 && (
        <Callout kind="err" role="alert" className="slide-up">
          <strong>First errors</strong>
          <ul className="cd-error-list">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}

const STEP_WORD: Record<string, string> = { pending: 'Waiting', running: 'Running', ok: 'Done', fail: 'Failed', skipped: 'Skipped' };

export function StepList() {
  const steps = useCode((s) => s.steps);
  const running = useCode((s) => s.pipelineRunning);
  const now = useNow(running);
  if (!steps.length) return null;
  const failed = steps.find((s) => s.status === 'fail');
  const allOk = !running && !failed && steps.every((s) => s.status === 'ok' || s.status === 'skipped');
  const finished = steps.filter((s) => s.status === 'ok' || s.status === 'skipped' || s.status === 'fail').length;
  return (
    <div className="cd-steps-card slide-up">
      <div className="cd-steps-head" aria-live="polite" role="status">
        {running ? (
          <span className="text-accent pg-inline">
            <span className="spinner" aria-hidden /> Build &amp; Deploy is running…
          </span>
        ) : failed ? (
          <span className="text-stop pg-inline">
            <Icon name="x" /> Stopped at “{failed.label}”
          </span>
        ) : allOk ? (
          <span className="text-go pg-inline">
            <Icon name="check" /> Deployed: every step passed
          </span>
        ) : (
          <span>Build &amp; Deploy</span>
        )}
        <span className="cd-steps-count">
          {finished} of {steps.length} steps
        </span>
      </div>
      <div className={`cd-steps-bar ${failed ? 'fail' : allOk ? 'ok' : ''}`} aria-hidden>
        <span style={{ transform: `scaleX(${steps.length ? finished / steps.length : 0})` }} />
      </div>
      <ol className="cd-steps stagger" aria-label="Build and deploy steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`cd-step ${s.status}`}>
            <span className="cd-step-icon" key={s.status} aria-hidden>
              {s.status === 'running' ? (
                <span className="spinner" />
              ) : s.status === 'ok' ? (
                <Icon name="check" size={15} />
              ) : s.status === 'fail' ? (
                <Icon name="x" size={15} />
              ) : s.status === 'skipped' ? (
                <Icon name="minus" size={14} />
              ) : (
                i + 1
              )}
            </span>
            <span className="cd-step-label">{s.label}</span>
            <span className="cd-step-state">
              {STEP_WORD[s.status]}
              {s.startedAt && (s.status === 'running' || s.endedAt) ? ` · ${formatElapsed((s.endedAt ?? now) - s.startedAt)}` : ''}
            </span>
            {s.detail && <span className="cd-step-detail">{s.detail}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
