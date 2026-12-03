// The controls every tuning test page shares (item 7 plan P5; MECHANISM-TOOLS-SPEC §8.2, §8.3, D14; DRIVE-TUNING-SPEC
// §5.5): an always-visible STOP (reachable by Tab), Start or a hold-to-run control for powered tests, Esc handled at page
// level while this is mounted, the status line (icon plus words), and the latched fault card with Clear.  Releasing the
// hold-to-run control stops the test: pointer up, Enter key up, focus loss, window blur, or the page hidden.  Space is
// never a stop key (it plays and pauses the replay bar app-wide).  Every guard is enforced on the robot; this mirrors it.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { TestTarget } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import {
  faultTitle,
  isTestActive,
  testKeyAction,
  testSession,
  testStatusText,
  useTestSession,
  useTestStartBlocked,
  type TestStartSpec,
} from '../robot/testSession';
import { STOP_REASON_ESC, type TestStatusIcon } from '../robot/testSessionCore';
import './testControls.css';

export interface TestControlsProps {
  /** The test the start control runs; omit it for STOP, the status line, and the fault card only. */
  spec?: TestStartSpec | null;
  /** A powered test: the start control is hold-to-run and releasing it stops the test. */
  holdToRun?: boolean;
  /** The page's own reason the test cannot start (battery, space card, prerequisites); null = none. */
  blockedReason?: string | null;
  /** Start control label (default "Start", or "Hold to run" for powered tests). */
  startLabel?: string;
  /** Esc stops the running test while this is mounted (default true). */
  escToStop?: boolean;
  /** The start was refused (the reason is also on the status line). */
  onStartError?(e: Error): void;
  /**
   * Show the latched fault card (default true).  When two TestControls are on screen at once (a test card and the page's
   * Safety column), pass false to all but one so the fault shows, and is announced (role=alert), only once.  Start stays
   * blocked either way, with the session's "Clear the fault first." reason.
   */
  showFault?: boolean;
}

const STATUS_ICON: Record<TestStatusIcon, string> = {
  idle: LINE_ICONS.clock,
  run: LINE_ICONS.play,
  stop: LINE_ICONS.stop,
  done: LINE_ICONS.check,
  fault: LINE_ICONS.warn,
};

export function TestControls({
  spec,
  holdToRun = false,
  blockedReason,
  startLabel,
  escToStop = true,
  onStartError,
  showFault = true,
}: TestControlsProps) {
  const state = useTestSession((s) => s);
  const kind: TestTarget['kind'] = spec?.target.kind ?? state.target?.kind ?? 'drive';
  const sessionBlocked = useTestStartBlocked(kind);
  const active = isTestActive(state);
  const reason = blockedReason || sessionBlocked;
  const status = testStatusText(state);
  const holding = useRef(false);
  const [clearError, setClearError] = useState<string | null>(null);

  // Page-level Esc: stops a running test from anywhere on the page.  Only Escape (testKeyAction maps Space to nothing).
  useEffect(() => {
    if (!escToStop) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (testKeyAction(e.key) !== 'stop') return;
      const s = testSession.getState();
      if (isTestActive(s) || s.held) testSession.stop(STOP_REASON_ESC);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [escToStop]);

  // Window blur, a hidden page, or leaving the page releases the hold-to-run control.
  useEffect(() => {
    if (!holdToRun) return;
    const release = () => {
      holding.current = false;
      testSession.release();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') release();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVis);
      release();
    };
  }, [holdToRun]);

  function start(hold: boolean) {
    if (!spec) return;
    testSession.start(spec, { holdToRun: hold }).catch((e: unknown) => onStartError?.(e instanceof Error ? e : new Error(String(e))));
  }

  function press() {
    if (holding.current) return;
    holding.current = true;
    const s = testSession.getState();
    if (isTestActive(s)) testSession.setHeld(true);
    else if (!reason) start(true);
  }
  function release() {
    if (!holding.current) return;
    holding.current = false;
    testSession.release();
  }

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is gone */
    }
    e.currentTarget.focus();
    press();
  };
  const onHoldKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) press();
  };
  const onHoldKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter') release();
  };

  const startText = startLabel ?? (holdToRun ? 'Hold to run' : 'Start');
  const held = holdToRun && state.held && active;

  return (
    <section className="tc" aria-label="Test controls">
      <div className="tc-row">
        {spec &&
          (holdToRun ? (
            <button
              type="button"
              className={`btn go tc-start tc-hold${held ? ' held' : ''}`}
              disabled={!!reason && !active}
              onPointerDown={onPointerDown}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
              onKeyDown={onHoldKeyDown}
              onKeyUp={onHoldKeyUp}
              onBlur={release}
              onContextMenu={(e) => e.preventDefault()}
            >
              <LineIcon className="tc-ic" d={LINE_ICONS.play} size={18} />
              {held ? 'Running: release to stop' : startText}
            </button>
          ) : (
            <button type="button" className="btn go tc-start" disabled={!!reason || active} onClick={() => start(false)}>
              <LineIcon className="tc-ic" d={LINE_ICONS.play} size={18} />
              {startText}
            </button>
          ))}
        <button
          type="button"
          className="btn stop tc-stop"
          aria-keyshortcuts="Escape"
          onClick={() => testSession.stop()}
        >
          <LineIcon className="tc-ic" d={LINE_ICONS.stop} size={18} solid />
          STOP
        </button>
      </div>

      {/* The live region holds the state and its reason; the elapsed time ticks in a separate timer (not announced). */}
      <div className={`tc-status tc-st-${status.icon}`}>
        <LineIcon className="tc-ic" d={STATUS_ICON[status.icon]} size={16} />
        <p className="tc-status-text" role="status">
          <span className="tc-word">{status.word}</span>
          {status.detail && <span className="tc-detail">{status.detail}</span>}
        </p>
        {status.elapsed && (
          <span className="tc-elapsed" role="timer">
            {status.elapsed}
          </span>
        )}
      </div>

      {reason && !active && spec && (
        <p className="tc-blocked">
          <LineIcon className="tc-ic" d={LINE_ICONS.lock} size={16} />
          <span>{reason}</span>
        </p>
      )}

      {showFault && state.fault && (
        <div className="tc-fault" role="alert">
          <LineIcon className="tc-ic" d={LINE_ICONS.warn} size={20} />
          <div className="tc-fault-text">
            <p className="tc-fault-title">{faultTitle(state.fault.kind)}</p>
            <p>{state.fault.message}</p>
            <p className="tc-fault-help">New tests stay blocked until you clear it. Fix the cause first.</p>
            {clearError && <p className="tc-fault-error">Could not clear: {clearError}</p>}
          </div>
          <button
            type="button"
            className="btn small tc-clear"
            onClick={() => {
              setClearError(null);
              testSession.clearFault().catch((e: unknown) => setClearError(e instanceof Error ? e.message : String(e)));
            }}
          >
            Clear
          </button>
        </div>
      )}

      <p className="tc-hint">
        {holdToRun
          ? 'Hold the button (or Enter) to run; letting go stops the test. STOP or Esc also stops it.'
          : 'STOP or Esc stops the test.'}
      </p>
    </section>
  );
}
