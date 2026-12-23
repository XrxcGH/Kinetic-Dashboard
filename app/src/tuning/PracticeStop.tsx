// Practice stop (SOLO-TESTING-SPEC §2.11): replaces "I read the safety card, and a teammate knows where STOP is." in
// click mode, once per app session, shared by every page.  A dry countdown starts (nothing is sent to the robot); it
// passes only when the person stops it with a real stop input (a key, a click, STOP, or gamepad X), and says which one.
// If it reaches 0 it fails.  Passing sets practicedThisSession, which gates the first click-mode powered start on every
// page (never safetyChecked, which Hold mode's checkbox can set); onPass lets the Safety card tick its own check.
// The UI audit (dev builds only, globalThis.__kineticAudit) also gets the page's old checkbox, passed in as
// auditCheckbox, because the audit script ticks [data-safety-check] (SOLO-TESTING-SPEC §2.11, removed in Phase B).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createCountdown, type Countdown, type CountdownSnapshot } from './countdown';
import { withEscNote } from './escStop';
import { isEscKey } from './runModel';
import { RunOverlay } from './RunOverlay';
import { markPracticed, getRunSettings, useRunSession } from './runSettings';
import { playCue, prepareCues } from './runCues';
import { useCancelInputs, type CancelInput } from './useCountdown';
import './testControls.css';

export const PRACTICE_SECONDS = 5;
export const PRACTICE_INTRO = 'Practice stopping once: a countdown starts and nothing moves. Stop it the way you would stop a real test.';
export const PRACTICE_FAIL = 'The countdown finished before you stopped it. Try again.';
export const PRACTICE_DONE = 'You practiced stopping this session.';

/** How the drill was stopped, in words for "Stopped with … You are ready."; null when the input does not pass. */
export function practiceHow(i: CancelInput): string | null {
  switch (i.via) {
    case 'key':
      if (isEscKey(i.key)) return 'Esc';
      if (i.key === ' ' || i.key === 'Spacebar') return 'Space';
      if (i.key === 'Enter') return 'Enter';
      return 'a key';
    case 'click':
      return i.onStop ? 'STOP' : 'a click';
    case 'gamepad':
      return i.x ? 'gamepad X' : null;
    default:
      return null;
  }
}

export function practicePassText(how: string): string {
  return `Stopped with ${how}. You are ready.`;
}

/** The dev-only audit path: the old checkbox renders too, only in a dev build under the UI audit. */
export function showAuditCheckbox(env: { DEV?: boolean } = { DEV: import.meta.env.DEV }, g: unknown = globalThis): boolean {
  return !!env?.DEV && !!(g as { __kineticAudit?: unknown } | undefined)?.__kineticAudit;
}

export interface PracticeStopProps {
  /** Passed: the Safety card ticks its own check (onCheck(true)). */
  onPass?(how: string): void;
  /** The Safety card's old checkbox, rendered only in a dev build under the UI audit. */
  auditCheckbox?: ReactNode;
  /** A compact form for a test card (one line and the button). */
  compact?: boolean;
}

type Outcome = { ok: true; text: string } | { ok: false; text: string } | null;

export function PracticeStop({ onPass, auditCheckbox, compact }: PracticeStopProps) {
  const practiced = useRunSession((s) => s.practicedThisSession);
  const cdRef = useRef<Countdown | null>(null);
  if (!cdRef.current) {
    cdRef.current = createCountdown({
      now: () => performance.now(),
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    });
  }
  const cd = cdRef.current;
  const [snap, setSnap] = useState<CountdownSnapshot>(() => cd.get());
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [open, setOpen] = useState(false);
  const passRef = useRef(onPass);
  passRef.current = onPass;
  useEffect(() => cd.subscribe(setSnap), [cd]);
  useEffect(() => () => cd.dispose(), [cd]);

  const counting = snap.state === 'counting';
  useCancelInputs(counting, (i) => {
    const how = practiceHow(i);
    if (how) {
      const text = how === 'Esc' ? withEscNote(practicePassText(how)) : practicePassText(how);
      cd.cancel(text);
      markPracticed();
      setOutcome({ ok: true, text });
      playCue('stopped', getRunSettings());
      passRef.current?.(how);
    } else if (i.via !== 'gamepad') {
      // blur, a hidden window, leaving the page, or a connection change: the drill just ends
      cd.cancel('Canceled.');
      setOutcome(null);
      setOpen(false);
    }
  }, 'Enter');

  function begin() {
    const s = getRunSettings();
    prepareCues(s);
    setOutcome(null);
    setOpen(true);
    cd.start({
      seconds: PRACTICE_SECONDS,
      gate: () => null,
      onTick: (left, last) => playCue(last ? 'tickLast' : 'tick', getRunSettings(), left),
      onFire: () => {
        setOutcome({ ok: false, text: PRACTICE_FAIL });
        playCue('fault', getRunSettings());
      },
    });
  }

  const viewState = counting ? 'counting' : outcome?.ok ? 'stopped' : outcome ? 'fault' : 'cancelled';
  return (
    <div className={`ps${compact ? ' ps-compact' : ''}`} data-practice-stop="">
      {!compact && <p className="ps-intro">{PRACTICE_INTRO}</p>}
      <div className="ps-row">
        <button type="button" className="btn ps-start" onClick={begin} disabled={counting}>
          {practiced ? 'Practice again' : 'Practice stopping'}
        </button>
        <p className="ps-result" role="status">
          {outcome ? outcome.text : practiced ? PRACTICE_DONE : compact ? 'Practice stopping once before the first test that moves.' : ''}
        </p>
      </div>
      {showAuditCheckbox() && auditCheckbox}
      {open && (
        <RunOverlay
          mode="full"
          state={viewState}
          title="Practice stop"
          instruction={counting ? 'Stop it now, the way you would stop a real test. Nothing moves.' : undefined}
          reason={outcome?.text ?? null}
          secondsLeft={snap.secondsLeft}
          legend="powered"
          graph={false}
          onStop={() => {
            /* the pointerdown on STOP already stopped the drill */
          }}
          onDismiss={() => {
            cd.reset();
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
