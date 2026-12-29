// Toast notifications.  notify('Saved', 'ok') from anywhere (no React needed); <ToastHost/> is mounted once in App.
// At most 4 toasts are shown (2 in a short window); they slide in and out.  An error or a warning that has no room waits
// with its time stopped, and shows again when another one closes; no number of notes takes it away.
//
// Placement (one rule for the whole app): toasts never float over the page.  <ToastHost/> is a lane in the app's
// column, between the page area and the replay and status bars.  It is closed (0 px) when no toast shows; while one
// does, it opens smoothly and the page area gets shorter by its height, so cards, the field, and any other content
// stay fully visible.  The UI audit's toast-covers check flags a toast drawn over a card, a panel, a canvas, or a
// dialog.  The lane is layered above a dialog's backdrop (so a toast raised from a dialog stays sharp and clickable);
// a dialog keeps clear of it instead: while toasts show, the host sets --toast-clear on <html> (the CSS px from the
// lane's top to the bottom of the window), and .modal-backdrop keeps its dialog above that line (theme.css).
//
// While an OpMode is in INIT or running (the `oneLine` prop), a message must not move what the drivers look at.  The lane
// then takes no height: it shows one message, on one line, in the right part of the status bar, which makes room for it.
// The others wait with their time stopped.  "Show all" opens the usual lane, so only a click moves the page then.
// Which one is on the line (lineToast): a STOP that did not work (NotifyOptions.stop), then errors, then warnings, then
// notes, the newest first.  But each warning and error has one turn there (TURN_MS) before the line goes back to an older
// one, and between two such turns a STOP that did not work has its own again.
//
// Screen readers: two hidden live regions say every new message once (an error at once, the others in turn), whether it
// is on the screen or waits.  The toasts themselves are no live region, so one that comes back is not read again.
//
// Timing (WCAG 2.2.1): the countdown pauses while the pointer is over a toast or the keyboard focus is inside it,
// and resumes with the time that was left.  A toast with a button goes away by itself too, after a longer time, except an
// error, a warning, Undo, and a toast that asks to stay (NotifyOptions.keep): nobody has to race a timer to get work
// back.  Escape closes the toast that has the focus, and the focus then goes back to where it was before it entered the
// toast.
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { create } from 'zustand';
import { restoreFocus } from '../lib/focus';
import { cssZoomFactor } from '../lib/uiScale';
import { errorText } from '../lib/text';
import { Icon } from './icons';

export type ToastKind = 'info' | 'ok' | 'warn' | 'err';

export interface ToastAction {
  label: string;
  onClick(): void;
}

export interface Toast {
  id: number;
  leaving?: boolean;
  kind: ToastKind;
  title?: string;
  text: string;
  action?: ToastAction;
  onClose?(): void;
  /** Stays until it is closed. */
  keep: boolean;
  page?: string;
  stop?: boolean;
  /** It had its turn on the one line. */
  seen?: boolean;
}

interface ToastState {
  toasts: Toast[];
  /** What the live regions say now. */
  spoken: { id: number; urgent: boolean; text: string }[];
}

const useToasts = create<ToastState>(() => ({ toasts: [], spoken: [] }));
let nextId = 1;

export interface NotifyOptions {
  title?: string;
  /** A button on the toast.  An error, a warning, or an Undo with a button stays until it is closed (timeoutMs is ignored). */
  action?: ToastAction;
  /** ms before it disappears (default 5 s, 15 s with a button, errors 12 s).  0 = stays until closed. */
  timeoutMs?: number;
  /** Stays until it is closed: for a button that is the only way to get work back. */
  keep?: boolean;
  /** The page it is about: it closes when the user leaves that page (closePageToasts). */
  page?: string;
  /** Closes it once this resolves: what it says is no longer true. */
  closeWhen?: Promise<unknown>;
  /** The person closed it (the × or Escape): not its button, a timer, or dismissToast. */
  onClose?(): void;
  /**
   * While the same message is still up, it stays (its time starts over) instead of a second copy.  An error or a warning
   * that stays does this by itself.  Without this, a message with no button takes the place of the same older one: it
   * slides in again, so a second refusal is seen (and read out) as a new one.
   */
  once?: boolean;
  /** The robot may still move although it should have stopped: on the one line it goes before all others. */
  stop?: boolean;
}

const DEFAULT_MS = 5000;
const ERROR_MS = 12000;
const ACTION_MS = 15000;
/** A turn on the one line: a little longer than a warning stays, so that one closes by itself. */
const TURN_MS = 5500;
/** How long a message stays in its live region, at most. */
const SPOKEN_MS = 10000;
/** Notes that are kept while an OpMode is on. */
const LINE_NOTES = 8;

const isProblem = (kind: ToastKind) => kind === 'err' || kind === 'warn';
const rank = (t: Toast) => (t.stop ? 3 : t.kind === 'err' ? 2 : t.kind === 'warn' ? 1 : 0);
const byRank = (a: Toast, b: Toast) => rank(b) - rank(a);

/** ms before a toast disappears by itself; 0 = it stays until it is closed. */
export function toastTimeout(kind: ToastKind, opts: Pick<NotifyOptions, 'action' | 'timeoutMs' | 'keep'>): number {
  if (opts.keep) return 0;
  if (opts.action && (isProblem(kind) || opts.action.label === 'Undo')) return 0;
  if (opts.timeoutMs != null) return opts.timeoutMs;
  if (opts.action) return ACTION_MS;
  return kind === 'err' ? ERROR_MS : DEFAULT_MS;
}

/** Countdown of each toast; paused while hovered or focused. */
interface Timer {
  remaining: number;
  started: number;
  handle?: number;
  hovered: boolean;
  focused: boolean;
  /** It waits for the one line, or all are open to be read. */
  held: boolean;
}
const timers = new Map<number, Timer>();

function startTimer(id: number) {
  const t = timers.get(id);
  if (!t || t.handle != null || t.hovered || t.focused || t.held) return;
  t.started = performance.now();
  t.handle = window.setTimeout(() => {
    t.handle = undefined;
    dismissToast(id);
  }, Math.max(0, t.remaining));
}

function stopTimer(id: number) {
  const t = timers.get(id);
  if (!t || t.handle == null) return;
  window.clearTimeout(t.handle);
  t.handle = undefined;
  t.remaining = Math.max(1500, t.remaining - (performance.now() - t.started)); // never vanish right after leaving
}

function dropTimer(id: number) {
  const t = timers.get(id);
  if (t?.handle != null) window.clearTimeout(t.handle);
  timers.delete(id);
}

/**
 * Toasts shown at once.  The lane pushes the page up, so in a short window (under 720 CSS px, like 1024x640, or
 * 1366x768 at 125 %) only 2 are kept and the page area stays usable; otherwise 4.
 */
function maxToasts(): number {
  return window.innerHeight / cssZoomFactor() < 720 ? 2 : 4;
}

/** The toasts with room in the lane: the newest, then errors, then warnings, then notes. */
function shownToasts(toasts: Toast[]): Toast[] {
  const up = toasts.filter((t) => !t.leaving).reverse();
  const [newest, ...rest] = up;
  if (up.length <= maxToasts()) return toasts;
  const shown = new Set([newest, ...rest.sort(byRank).slice(0, maxToasts() - 1)]);
  return toasts.filter((t) => t.leaving || shown.has(t));
}

/** The toast on the one line: the one with the focus, else a problem that had no turn yet, else the first by rank. */
function lineToast(toasts: Toast[], focusedId: number | null): Toast | undefined {
  const up = toasts.filter((t) => !t.leaving).reverse().sort(byRank);
  return up.find((t) => t.id === focusedId) ?? up.find((t) => isProblem(t.kind) && !t.seen) ?? up[0];
}

/** After the turn of `id`, or its end, a STOP that did not work is due again (unless `id` is one itself). */
function afterTurn(toasts: Toast[], id: number): Toast[] {
  const again = !toasts.find((t) => t.id === id)?.stop;
  return toasts.map((t) => (t.id === id ? { ...t, seen: true } : t.stop && again ? { ...t, seen: false } : t));
}

/** Verbs that begin a sentence about what to do.  Not those that can name a thing ("Update failed."). */
const DO = /^(Add|Allow|Check|Choose|Click|Close|Connect|Disconnect|Enter|Exit|Free|Give|Install|Join|Keep|Make|Open|Pick|Plug|Press|Put|Reload|Remove|Rename|Restart|Save|See|Select|Set|Start|Stop|Switch|Try|Turn|Type|Unlock|Use|Wait) /;

/** A message for the one line, which cuts off its end: the sentences that say what to do, then the rest. */
export function doFirst(text: string): [string, string] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  return [sentences.filter((s) => DO.test(s)).join(' '), sentences.filter((s) => !DO.test(s)).join(' ')];
}

/** An OpMode is on (the host's `oneLine`). */
let lineOn = false;

export function notify(text: string, kind: ToastKind = 'info', opts: NotifyOptions = {}): number {
  const timeout = toastTimeout(kind, opts);
  // One with closeWhen has its own end, so it is never taken for an older copy that is about to close.
  const once = opts.once || (timeout <= 0 && isProblem(kind) && !opts.closeWhen);
  const up = once ? useToasts.getState().toasts.find((t) => !t.leaving && t.kind === kind && t.title === opts.title && t.text === text) : undefined;
  if (up) {
    const t = timers.get(up.id);
    if (t) {
      stopTimer(up.id);
      t.remaining = timeout;
      startTimer(up.id);
    }
    useToasts.setState((s) => ({ toasts: s.toasts.map((x) => (x.id === up.id ? { ...x, action: opts.action, onClose: opts.onClose, seen: false } : x)) }));
    closeOn(up.id, opts.closeWhen);
    return up.id;
  }
  const id = nextId++;
  // One that has the keyboard focus stays, so the focus is not lost.
  const older =
    opts.action || opts.closeWhen
      ? undefined
      : useToasts.getState().toasts.find((t) => !t.leaving && !t.action && t.kind === kind && t.title === opts.title && t.text === text && !timers.get(t.id)?.focused);
  const toast: Toast = { id, kind, text, title: opts.title, action: opts.action, onClose: opts.onClose, keep: timeout <= 0, page: opts.page, stop: opts.stop };
  useToasts.setState((s) => {
    // Over the cap, a new note takes the place of the oldest note that would go away by itself, else of the oldest Undo.
    // An error or a warning is never dropped (shownToasts).
    let kept = s.toasts.filter((t) => !t.leaving && t !== older);
    const notes = isProblem(kind) ? [] : kept.filter((t) => !isProblem(t.kind));
    while (notes.length >= (lineOn ? LINE_NOTES : maxToasts())) {
      const [drop] = notes.splice(Math.max(0, notes.findIndex((t) => !t.keep)), 1);
      kept = kept.filter((t) => t !== drop);
    }
    // Toasts pushed out by the cap lose their timers too.
    for (const t of s.toasts) if (!kept.includes(t)) dropTimer(t.id);
    const words = [opts.title && (/[.!?]$/.test(opts.title) ? opts.title : `${opts.title}.`), text, opts.action && `Button: ${opts.action.label}`];
    const say = { id, urgent: kind === 'err', text: `${TOAST_WORD[kind]}: ${words.filter(Boolean).join(' ')}` };
    return { toasts: [...kept, toast], spoken: [...s.spoken.filter((x) => x.id !== older?.id), say] };
  });
  window.setTimeout(() => useToasts.setState((s) => ({ spoken: s.spoken.filter((x) => x.id !== id) })), SPOKEN_MS);
  if (timeout > 0) {
    timers.set(id, { remaining: timeout, started: 0, hovered: false, focused: false, held: false });
    startTimer(id);
  }
  closeOn(id, opts.closeWhen);
  return id;
}

function closeOn(id: number, when: Promise<unknown> | undefined) {
  when?.then(
    () => dismissToast(id),
    () => undefined,
  );
}

export function dismissToast(id: number) {
  dropTimer(id);
  // Slide out, then remove.
  useToasts.setState((s) => ({ toasts: afterTurn(s.toasts, id).map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
  window.setTimeout(() => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id), spoken: s.spoken.filter((x) => x.id !== id) })), 200);
}

/** Closes the toasts about `page` (the user left it). */
export function closePageToasts(page: string) {
  for (const t of useToasts.getState().toasts) if (t.page === page && !t.leaving) dismissToast(t.id);
}

/** Shows an error toast for a rejected promise / failed ResultMsg. */
export function notifyError(prefix: string, e: unknown) {
  notify(`${prefix}: ${errorText(e)}`, 'err');
}

const TOAST_ICON: Record<ToastKind, string> = { info: 'i', ok: '✓', warn: '!', err: '✕' };
const TOAST_WORD: Record<ToastKind, string> = { info: 'Note', ok: 'Done', warn: 'Warning', err: 'Error' };

export function ToastHost({ oneLine = false }: { oneLine?: boolean }) {
  const all = useToasts((s) => s.toasts);
  const spoken = useToasts((s) => s.spoken);
  /** "Show all" was pressed: the usual lane, until "Show less", the last message, or the end of the OpMode. */
  const [expanded, setExpanded] = useState(false);
  const [moreFocused, setMoreFocused] = useState(false);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  /** The one line cuts its message off. */
  const [cut, setCut] = useState(false);
  const line = oneLine && !expanded;
  const lineId = line ? lineToast(all, focusedId)?.id : undefined;
  const toasts = line ? all.filter((t) => t.id === lineId) : oneLine ? [...all].sort(byRank) : shownToasts(all);
  const count = all.filter((t) => !t.leaving).length;
  const showMore = oneLine && count > 0 && (expanded || cut || count > 1);
  // Where the focus was before it entered the toast stack, to give it back when a focused toast closes.
  const cameFrom = useRef<HTMLElement | null>(null);
  const stackRef = useRef<HTMLDivElement>(null);

  /** Pauses a toast's timer while it is hovered, focused, or held (`key`), and resumes it when that ends. */
  const setPaused = (id: number, key: 'hovered' | 'focused' | 'held', on: boolean) => {
    const t = timers.get(id);
    if (!t) return;
    t[key] = on;
    if (on) stopTimer(id);
    else startTimer(id);
  };

  /** Closes a toast; when it held the focus, the focus goes back to where it came from. */
  const close = (id: number, el: HTMLElement | null) => {
    const hadFocus = !!el && el.contains(document.activeElement);
    dismissToast(id);
    if (hadFocus) {
      const back = cameFrom.current;
      cameFrom.current = null;
      restoreFocus(back);
    }
  };

  const onStackFocus = (e: ReactFocusEvent<HTMLDivElement>) => {
    const from = e.relatedTarget as HTMLElement | null;
    if (!from || !stackRef.current?.contains(from)) cameFrom.current = from instanceof HTMLElement ? from : null;
  };

  // The lane opens while any toast is showing and closes as the last one leaves (it slides out while the lane shrinks).
  const open = toasts.some((t) => !t.leaving);

  useEffect(() => {
    if (!oneLine || count === 0) setExpanded(false);
  }, [oneLine, count]);
  useEffect(() => {
    if (!showMore) setMoreFocused(false); // a button that goes away sends no blur
  }, [showMore]);
  useEffect(() => {
    lineOn = oneLine;
    return () => {
      lineOn = false;
    };
  }, [oneLine]);
  useEffect(() => {
    for (const t of all) {
      const shown = toasts.includes(t);
      const timer = timers.get(t.id);
      if (timer && !shown) timer.hovered = false; // one that goes away under the pointer sends no mouseleave
      setPaused(t.id, 'held', oneLine ? expanded || (showMore && moreFocused) || !shown : isProblem(t.kind) && !shown);
    }
  }, [all, oneLine, expanded, showMore, moreFocused, lineId]);
  useEffect(() => {
    if (lineId == null) return;
    const turn = window.setTimeout(() => useToasts.setState((s) => ({ toasts: afterTurn(s.toasts, lineId) })), TURN_MS);
    return () => window.clearTimeout(turn);
  }, [lineId]);
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!line || !stack) {
      setCut(false);
      return;
    }
    const measure = () => setCut([...stack.querySelectorAll('.toast-title, .toast-do, .toast-text')].some((el) => el.scrollWidth > el.clientWidth + 1));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stack);
    return () => ro.disconnect();
  }, [line, lineId]);

  // While the lane is open, tell dialogs how much of the window's bottom it takes (where it ends up, not where it is
  // while it opens): from the top of its stack to the bottom of the window, in CSS px.
  const laneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const lane = laneRef.current;
    const stack = stackRef.current;
    if (!open || !lane || !stack) {
      root.style.removeProperty('--toast-clear');
      return;
    }
    const update = () => {
      // On the one line the stack lies over the status bar, under the lane's own box.
      const bottom = (line ? stack : lane).getBoundingClientRect().bottom;
      const below = Math.max(0, (window.innerHeight - bottom) / cssZoomFactor());
      root.style.setProperty('--toast-clear', `${Math.ceil(below + stack.offsetHeight)}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(stack);
    ro.observe(lane);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty('--toast-clear');
    };
  }, [open, line]);

  return (
    <div ref={laneRef} className={`toast-lane ${open ? 'open' : ''} ${line ? 'one-line' : ''}`}>
      {/* Always there, so the first message is announced too. */}
      {(['status', 'alert'] as const).map((role) => (
        <div key={role} className="sr-only" role={role} aria-atomic={false}>
          {spoken.filter((x) => x.urgent === (role === 'alert')).map((x) => (
            <p key={x.id}>{x.text}</p>
          ))}
        </div>
      ))}
      <div className="toast-lane-clip">
        {showMore && (
          <button
            type="button"
            className="btn small toast-more"
            aria-expanded={expanded}
            title={expanded ? 'Back to one line, so the page has its full height' : 'Show every message in full. The page gets shorter while they are open.'}
            onClick={() => setExpanded(!expanded)}
            onFocus={() => setMoreFocused(true)}
            onBlur={() => setMoreFocused(false)}
          >
            {expanded ? 'Show less' : count > 1 ? `Show all (${count})` : 'Show all'}
          </button>
        )}
        <div ref={stackRef} className="toast-stack" onFocus={onStackFocus}>
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`toast ${t.kind === 'info' ? '' : t.kind} ${t.leaving ? 'leaving' : ''}`}
              onMouseEnter={() => setPaused(t.id, 'hovered', true)}
              onMouseLeave={() => setPaused(t.id, 'hovered', false)}
              onFocus={() => {
                setPaused(t.id, 'focused', true);
                setFocusedId(t.id);
              }}
              onBlur={(e: ReactFocusEvent<HTMLDivElement>) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setPaused(t.id, 'focused', false);
                setFocusedId((id) => (id === t.id ? null : id));
              }}
              onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
                if (e.key !== 'Escape') return;
                e.stopPropagation();
                t.onClose?.();
                close(t.id, e.currentTarget);
              }}
            >
              <span className="toast-icon" aria-hidden>
                {TOAST_ICON[t.kind]}
              </span>
              <div className="toast-body">
                <span className="sr-only">{TOAST_WORD[t.kind]}: </span>
                {t.title && <div className="toast-title" title={line ? t.title : undefined} data-audit-allow-truncate={line ? '' : undefined}>{t.title}</div>}
                {line ? (
                  doFirst(t.text).map(
                    (part, i) =>
                      part && (
                        <span key={i} className={i ? 'toast-text' : 'toast-do'} title={t.text} data-audit-allow-truncate="">
                          {part}
                        </span>
                      ),
                  )
                ) : (
                  <span className="toast-text">{t.text}</span>
                )}
                {t.action && (
                  <div className="toast-action">
                    <button
                      className="btn small primary"
                      onClick={(e) => {
                        t.action!.onClick();
                        close(t.id, e.currentTarget.closest('.toast'));
                      }}
                    >
                      {t.action.label}
                    </button>
                  </div>
                )}
              </div>
              <button
                className="toast-close"
                onClick={(e) => {
                  t.onClose?.();
                  close(t.id, e.currentTarget.closest('.toast'));
                }}
                title="Close (Esc)"
                aria-label="Close this message"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
