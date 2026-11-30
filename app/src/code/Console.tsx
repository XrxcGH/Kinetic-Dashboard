// Live console for builds, installs, and clones: colored lines, smooth auto-scroll, result badge, elapsed time.
import { useEffect, useRef, useState } from 'react';
import { notify } from '../components/toast';
import { cancelJob, clearConsole, useCode } from './codeStore';
import { firstErrors, formatElapsed, gradleDuration } from './logic';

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
  if (status === 'cancelled') return <span className="badge warn">■ {title} cancelled</span>;
  if (status === 'ok') {
    const d = isBuild ? gradleDuration(lines.map((l) => l.text)) : null;
    return <span className="badge ok pop-in">✓ {isBuild ? 'BUILD SUCCESSFUL' : `${title} succeeded`}{d ? ` in ${d}` : ''}</span>;
  }
  return <span className="badge err pop-in shake">✕ {isBuild ? 'BUILD FAILED' : `${title} failed`}</span>;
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
    <div className="col" style={{ gap: 8, minWidth: 0 }}>
      <div className="cd-console-head">
        <span aria-live="polite" role="status" className="row" style={{ gap: 8 }}>
          <JobBadge />
          {startedAt != null && (
            <span className="mono" title="Elapsed time">
              ⏱ {formatElapsed(elapsed)}
            </span>
          )}
        </span>
        <span className="spacer" />
        {status === 'running' && (
          <button className="btn stop small" onClick={() => void cancelJob()} aria-label={`Cancel ${title}`}>
            ■ Cancel
          </button>
        )}
        <button className="btn ghost small" onClick={copy} disabled={!lines.length} aria-label="Copy the console text">
          ⧉ Copy
        </button>
        <button className="btn ghost small" onClick={clearConsole} disabled={status === 'running' || !lines.length} aria-label="Clear the console">
          ⌫ Clear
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
          <div className="cl-empty">Output of builds, installs, and clones appears here.</div>
        ) : (
          lines.map((l) => (
            <div key={l.n} className={`cl cl-${l.kind}`}>
              {l.text || ' '}
            </div>
          ))
        )}
      </div>
      {errors.length > 0 && (
        <div className="cd-callout err" role="alert">
          <span className="cd-callout-icon" aria-hidden>
            ✕
          </span>
          <div className="cd-callout-body">
            <strong>First errors:</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {errors.map((e) => (
                <li key={e} className="mono" style={{ fontSize: 13 }}>
                  {e}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

const STEP_ICON: Record<string, string> = { pending: '·', running: '', ok: '✓', fail: '✕', skipped: '–' };
const STEP_WORD: Record<string, string> = { pending: 'Waiting', running: 'Running', ok: 'Done', fail: 'Failed', skipped: 'Skipped' };

export function StepList() {
  const steps = useCode((s) => s.steps);
  const running = useCode((s) => s.pipelineRunning);
  const now = useNow(running);
  if (!steps.length) return null;
  const failed = steps.find((s) => s.status === 'fail');
  const allOk = !running && !failed && steps.every((s) => s.status === 'ok' || s.status === 'skipped');
  return (
    <div className="col" style={{ gap: 6 }}>
      <div aria-live="polite" role="status" style={{ fontWeight: 700 }}>
        {running ? (
          <span className="text-accent">
            <span className="spinner" aria-hidden /> Build &amp; Deploy is running…
          </span>
        ) : failed ? (
          <span className="text-stop">✕ Stopped at “{failed.label}”.</span>
        ) : allOk ? (
          <span className="text-go">✓ Deployed: every step passed.</span>
        ) : null}
      </div>
      <ol className="cd-steps stagger" aria-label="Build and deploy steps">
        {steps.map((s) => (
          <li key={s.id} className={`cd-step ${s.status}`}>
            <span className="cd-step-icon" key={s.status} aria-hidden>
              {s.status === 'running' ? <span className="spinner" /> : STEP_ICON[s.status]}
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
