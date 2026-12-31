// The run view: opens at the start click and covers the window until a few seconds after the end,
// readable from about 3 m: the test name, a big state word with its own icon ("Starting in 3", "Running", "Push now",
// "Hold still", "Done", "Stopped", "Fault", "Canceled", "Not started"), one instruction line, one key number, progress against the time
// limit, a large STOP, and the stop legend.  "Show the graph" shrinks it to a top band (the page stays inert, and a click
// outside the band still stops).  Band-view runs (live edit, Calibrate's sweep) open straight into the band with the
// page usable.  Rendered through a portal by the control that started the run; the stop inputs themselves are wired by
// that control (TestControls) or by useCountdown, so this view only reports STOP and dismissal.
// Accessibility: role alertdialog, focus on STOP, one polite live region for state changes only (never each second),
// icons and words for every state (color never alone), text wraps, reduced motion steps the bar.  While it is open the
// screen wake lock is requested when the platform has it, and in the desktop app the main process also keeps the display
// awake (powerSaveBlocker) until the run ends, the view closes, or the robot disconnects.  "Show the graph" is a pointer
// control on purpose: during a powered run every non-modifier key (Tab and Enter included) stops the robot, and that
// rule wins.
// The legend names gamepad X only while X really stops the run (a page holds the gamepad remote, it is on, and the
// library has the gamepad monitor), and "X or B" while the robot's own solo rules read them.
// While the robot waits for a gamepad answer, its prompt is the instruction line; in the simulator only, small A, X,
// and B buttons beside it press those buttons on the simulated gamepad (they never stop the run).
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import { holdPowerSaveBlocker } from '../lib/ipc';
import { useStopToast } from '../components/toast';
import { useRobot } from '../robot/store';
import { StopButton } from '../robot/StopButton';
import { legendText, progressText, runStateAnnounce, runStateWord, type LegendKind, type RunViewState } from './runModel';
import { useRemote, remoteStops } from './useGamepadRemote';
import './runOverlay.css';

export interface RunOverlayProps {
  mode: 'full' | 'band';
  state: RunViewState;
  title: string;
  instruction?: string;
  keyNumber?: string | null;
  secondsLeft?: number;
  elapsedS?: number;
  capS?: number | null;
  legend: LegendKind;
  reason?: string | null;
  onStop(): void;
  onDismiss(): void;
  /** Extra short lines under the instruction ("Full power", "Keep the Driver Hub in your hand"). */
  lines?: readonly string[];
  /** The space the test needs (a drawing and its first line), shown while it counts down. */
  space?: ReactNode;
  /** Offer "Show the graph" while it runs in full mode (default true). */
  graph?: boolean;
  /** Render in place instead of through a portal into document.body (default true: a portal). */
  portal?: boolean;
  /** The robot's solo rules apply to this run: gamepad X and B stop it on the robot itself. */
  robotStops?: boolean;
  /** Simulator only: the gamepad buttons that answer the robot's prompt, and what pressing one does. */
  answers?: { keys: readonly ('a' | 'x' | 'b')[]; onAnswer(key: 'a' | 'x' | 'b'): void } | null;
}

const ANSWER_NAMES = { a: 'A', x: 'X', b: 'B' } as const;

const ICON: Record<RunViewState, string> = {
  counting: LINE_ICONS.clock,
  running: LINE_ICONS.play,
  push: LINE_ICONS.chevron,
  still: LINE_ICONS.pause,
  waiting: LINE_ICONS.pause,
  done: LINE_ICONS.check,
  stopped: LINE_ICONS.stop,
  fault: LINE_ICONS.warn,
  cancelled: LINE_ICONS.stop,
  refused: LINE_ICONS.stop,
};

const TERMINAL: ReadonlySet<RunViewState> = new Set(['done', 'stopped', 'fault', 'cancelled', 'refused']);
/** Close (and any key or click) dismisses the ended view only after this long. */
export const CLOSE_ARM_MS = 300;

/** The state's tone class (an icon and the word carry the meaning; the tone only adds color). */
function toneOf(state: RunViewState): string {
  if (state === 'done') return 'ok';
  if (state === 'fault') return 'fault';
  if (state === 'stopped' || state === 'cancelled' || state === 'refused') return 'stop';
  if (state === 'counting' || state === 'waiting') return 'count';
  return 'run';
}

type WakeLockLike = { release(): Promise<void> };
type WakeNavigator = Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } };

/** Whether the platform offers the screen wake lock (else the Safety card says "Keep the laptop awake while you test."). */
export function wakeLockAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as WakeNavigator).wakeLock;
}

/** Holds the screen wake lock while mounted, when the platform has it. */
function useWakeLock(): void {
  useEffect(() => {
    let lock: WakeLockLike | null = null;
    let gone = false;
    const nav = typeof navigator !== 'undefined' ? (navigator as WakeNavigator) : null;
    nav?.wakeLock
      ?.request('screen')
      .then((l) => {
        if (gone) void l.release().catch(() => undefined);
        else lock = l;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      if (lock) void lock.release().catch(() => undefined);
    };
  }, []);
}

/**
 * In the desktop app, keeps the display awake (main-process powerSaveBlocker) while `on`: the run has not ended and the
 * robot is connected.  Released when `on` turns false or the view closes; the main process also releases it when the
 * page reloads or the window closes.  Nothing in a plain browser.
 */
function usePowerSaveBlocker(on: boolean): void {
  useEffect(() => (on ? holdPowerSaveBlocker() : undefined), [on]);
}

/** Makes the app (everything in #root) inert while `on`, so the run view's own controls are the only ones. */
function useInertPage(on: boolean): void {
  useEffect(() => {
    if (!on || typeof document === 'undefined') return;
    const root = document.getElementById('root');
    if (!root) return;
    const had = root.hasAttribute('inert');
    root.setAttribute('inert', '');
    return () => {
      if (!had) root.removeAttribute('inert');
    };
  }, [on]);
}

export function RunOverlay(p: RunOverlayProps) {
  const titleId = useId();
  const descId = useId();
  const [graphBand, setGraphBand] = useState(false);
  const terminal = TERMINAL.has(p.state);
  const band = p.mode === 'band' || graphBand;
  const stopRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(p.onDismiss);
  dismiss.current = p.onDismiss;
  /** Close works only a moment after the end, so the STOP press that ended it never also closes it. */
  const armedRef = useRef(false);
  const padStops = useRemote(remoteStops);
  useWakeLock();
  const robotConnected = useRobot((s) => s.status === 'connected');
  usePowerSaveBlocker(!terminal && robotConnected);
  useInertPage(p.mode === 'full');
  // The full view covers the messages and makes their live region inert, so it shows and says a STOP message itself.
  const stopToast = useStopToast();
  const stopNote = band ? undefined : stopToast;
  // The live region starts empty and is filled after it mounts, so its first state is announced too.
  const [announce, setAnnounce] = useState('');
  const announceText = `${runStateAnnounce(p.state)}${p.reason ? `. ${p.reason}` : ''}`;
  useEffect(() => {
    setAnnounce(announceText);
  }, [announceText]);

  // Focus STOP when it opens (and Close once it ended); give focus back to where it was when it closes.
  useEffect(() => {
    const prev = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    return () => {
      try {
        if (prev && prev.isConnected && !prev.closest('[inert]')) prev.focus();
      } catch {
        /* the element is gone */
      }
    };
  }, []);
  useEffect(() => {
    (terminal ? closeRef.current : stopRef.current)?.focus();
  }, [terminal]);

  // Once it ended, any key or click closes it (after a moment, so the stop itself does not).
  useEffect(() => {
    if (!terminal) return;
    armedRef.current = false;
    const t = setTimeout(() => (armedRef.current = true), CLOSE_ARM_MS);
    const close = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.op-stop')) return; // STOP of the OpMode, which still runs
      if (!armedRef.current || (e instanceof KeyboardEvent && (e.repeat || e.key === 'Tab'))) return;
      dismiss.current();
    };
    window.addEventListener('keydown', close, true);
    window.addEventListener('pointerdown', close, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('pointerdown', close, true);
    };
  }, [terminal]);

  const word = runStateWord(p.state, p.secondsLeft);
  const showGraph = p.mode === 'full' && p.graph !== false && !terminal && p.state !== 'counting';
  const progress = !terminal && p.state !== 'counting' && p.elapsedS != null;
  const cap = p.capS != null && p.capS > 0 ? p.capS : null;
  const pct = cap ? Math.min(100, Math.max(0, ((p.elapsedS ?? 0) / cap) * 100)) : null;

  const view = (
    <div className={`ro-root ro-${band ? 'band' : 'full'} ro-t-${toneOf(p.state)}`} data-run-overlay="">
      <div className="ro-panel" role="alertdialog" aria-modal={p.mode === 'full'} aria-labelledby={titleId} aria-describedby={descId}>
        <h2 id={titleId} className="ro-title">
          {p.title}
        </h2>
        <span id={descId} className="ro-sr">
          {word}
          {p.instruction ? `. ${p.instruction}` : ''}
        </span>
        <div className="ro-state">
          <LineIcon className="ro-state-ic" d={ICON[p.state]} size={band ? 28 : 56} solid={p.state === 'stopped' || p.state === 'cancelled' || p.state === 'refused'} />
          <span className="ro-word" aria-hidden="true">
            {word}
          </span>
        </div>
        <p className="ro-live" aria-live="polite" role="status">
          {announce}
        </p>
        {(p.reason || p.instruction) && (
          <p className="ro-instruction">
            {terminal && p.reason ? p.reason : p.instruction}
            {!terminal && p.answers && p.answers.keys.length > 0 && (
              <span className="ro-answers" role="group" aria-label="Simulated gamepad">
                {p.answers.keys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="btn small ro-answer"
                    data-run-nostop=""
                    aria-label={`Press ${ANSWER_NAMES[k]} on the simulated gamepad`}
                    title={`Press ${ANSWER_NAMES[k]} on the simulated gamepad`}
                    onClick={() => p.answers?.onAnswer(k)}
                  >
                    {ANSWER_NAMES[k]}
                  </button>
                ))}
              </span>
            )}
          </p>
        )}
        {p.lines && p.lines.length > 0 && (
          <ul className={`ro-lines${band ? ' ro-lines-band' : ''}`}>
            {p.lines.map((l) => (
              <li key={l}>
                <LineIcon className="ro-line-ic" d={LINE_ICONS.info} size={band ? 14 : 18} />
                <span>{l}</span>
              </li>
            ))}
          </ul>
        )}
        {!band && p.state === 'counting' && p.space && <div className="ro-space">{p.space}</div>}
        {p.keyNumber && !band && <p className="ro-key">{p.keyNumber}</p>}
        {progress && (
          <div className="ro-progress">
            {pct != null && (
              <div
                className="ro-bar"
                role="progressbar"
                aria-label="Time used"
                aria-valuemin={0}
                aria-valuemax={Math.round(cap!)}
                aria-valuenow={Math.round(p.elapsedS ?? 0)}
                aria-valuetext={progressText(p.elapsedS ?? 0, cap)}
              >
                <span className="ro-bar-fill" style={{ width: `${pct}%` }} />
              </div>
            )}
            <span className="ro-time">{progressText(p.elapsedS ?? 0, cap)}</span>
          </div>
        )}
        {stopNote && (
          <p className="ro-stop-note" role="alert">
            {stopNote.title ? `${stopNote.title}. ` : ''}
            {stopNote.text}
          </p>
        )}
        <div className="ro-actions">
          {terminal ? (
            <button
              key="close"
              ref={closeRef}
              type="button"
              className="btn ro-close"
              onClick={() => {
                if (armedRef.current) p.onDismiss();
              }}
            >
              Close
            </button>
          ) : (
            <button key="stop" ref={stopRef} type="button" className="btn stop ro-stop" data-run-stop="" data-own-stop="run" aria-keyshortcuts="Escape" onClick={() => p.onStop()}>
              <LineIcon className="ro-stop-ic" d={LINE_ICONS.stop} size={band ? 26 : 56} solid />
              STOP
            </button>
          )}
          {/* The test ended, but its OpMode can still run, and this view still covers the page's STOP. */}
          {terminal && <StopButton className="ro-op-stop" />}
          {showGraph && (
            <button type="button" className="btn ro-graph" data-run-nostop="" aria-pressed={graphBand} onClick={() => setGraphBand((b) => !b)}>
              {graphBand ? 'Hide the graph' : 'Show the graph'}
            </button>
          )}
        </div>
        {!terminal && <p className="ro-legend">{legendText(p.legend, padStops || !!p.robotStops, !!p.robotStops)}</p>}
      </div>
    </div>
  );
  if (p.portal === false || typeof document === 'undefined' || !document.body) return view;
  return createPortal(view, document.body);
}
