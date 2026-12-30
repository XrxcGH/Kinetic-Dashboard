// Modal dialog + promise-based confirm / prompt dialogs.
//   <Modal title="..." onClose={...} actions={<button/>}>...</Modal>
//   if (await askConfirm({ title: 'Delete tab?', message: '...', danger: true })) ...
//   const name = await askText({ title: 'Rename', initial: 'Tab 1' });   // null when cancelled
//   const pick = await askChoice({ title: '...', choices: [{ id: 'save', label: 'Save all' }, ...] });  // null = Cancel
// <DialogHost/> is mounted once in App.
//
// The dialog renders into document.body (a portal), so it always covers the whole window, whatever the page around
// it does with overflow or transforms.  The title row and the action row stay in place; the body scrolls.  Keyboard:
// Escape closes the top dialog, Tab stays inside it, and the focus returns to where it was when the dialog closes.
// It covers the STOP of the connection bar, so its title row has one while an OpMode may be running, and a click where
// the bar's STOP shows through the backdrop also sends STOP.  Neither closes the dialog.
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { StopButton, stopBehind } from '../robot/StopButton';
import { captureReturnFocus, focusIsLost, restoreFocus, type FocusTarget } from '../lib/focus';

export interface ModalProps {
  title: ReactNode;
  onClose(): void;
  children: ReactNode;
  actions?: ReactNode;
  width?: number | string;
  /** Extra element in the header, right of the title. */
  headerExtra?: ReactNode;
  /** id of the element that describes the dialog (aria-describedby), e.g. a confirmation's message. */
  describedBy?: string;
  /** 'alertdialog' for confirmations of destructive actions; 'dialog' otherwise. */
  role?: 'dialog' | 'alertdialog';
  /**
   * Where the focus goes on close when the element that opened the dialog is gone (removed widget, closed menu
   * item).  Without it, the focus goes to the page content.
   */
  returnFocus?: () => FocusTarget | null | undefined;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Open dialogs, bottom to top: only the top one reacts to Escape. */
const openModals: symbol[] = [];
const closedListeners = new Set<() => void>();
/** Calls `fn` after the last open dialog closed.  Returns the unsubscribe. */
export function onModalsClosed(fn: () => void): () => void {
  closedListeners.add(fn);
  return () => void closedListeners.delete(fn);
}

/** True while any dialog is open: page-wide shortcuts must not act behind it (only Escape is stopped here). */
export const modalOpen = () => openModals.length > 0;
/** Dialog element -> where it gives the focus back (for a dialog opened from inside another one). */
const dialogReturns = new WeakMap<Element, FocusTarget | null>();

/**
 * What every modal dialog does with the keyboard, for `dialogRef` (an element with tabIndex -1): Escape closes the top
 * dialog, Tab stays inside, the focus moves in on open, and goes back to where it was on close.  Returns the dialog's
 * onKeyDown.  <Modal> uses it; so does a dialog with its own frame, such as the Code Editor's Go to file.
 */
export function useModalKeyboard(
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  returnFocus?: ModalProps['returnFocus'],
): (e: ReactKeyboardEvent<HTMLElement>) => void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  // The element to give the focus back to, read during the FIRST render: a child's autoFocus is applied in the
  // commit, before any effect of this component runs, so an effect would already see the focus inside the dialog.
  const [returnTo] = useState(captureReturnFocus);
  // When this dialog replaces another one (the next queued confirm), the opener is a button of that dialog, which
  // is about to go away: then fall back to where that dialog would have returned the focus.
  const [openerDialog] = useState(() => returnTo?.closest('.modal') ?? null);

  useEffect(() => {
    const me = Symbol('modal');
    openModals.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || openModals[openModals.length - 1] !== me) return;
      // An open popup menu (it lives outside the dialog) handles Escape itself; close the dialog on the next press.
      const menu = document.querySelector('.menu');
      if (menu && !dialogRef.current?.contains(menu) && menu.contains(document.activeElement)) return;
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const at = openModals.indexOf(me);
      if (at >= 0) openModals.splice(at, 1);
      // Later: another dialog can take its place in the same update, and what the dialog did comes first.
      setTimeout(() => {
        if (!openModals.length) closedListeners.forEach((fn) => fn());
      }, 0);
    };
  }, []);

  // Move the focus into the dialog (unless a child already took it), and give it back on close: to the opener, or
  // (when the opener is gone) to returnFocus(), or to the page content.  Left alone when the focus already moved
  // somewhere deliberate (for example a page the dialog navigated to focused its own field).
  useEffect(() => {
    const el = dialogRef.current;
    if (el) dialogReturns.set(el, returnTo);
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => {
      if (!focusIsLost(el)) return;
      restoreFocus(returnTo, () => returnFocusRef.current?.() ?? (openerDialog ? dialogReturns.get(openerDialog) : null));
    };
  }, [returnTo, openerDialog]);

  // Keep Tab inside the dialog.
  return (e) => {
    // A held Enter presses one button once: the focus moves on, and the repeats would press whatever it lands on.  STOP
    // takes every one.
    if (e.key === 'Enter' && e.repeat && (e.target as Element).closest('button:not(.op-stop)')) e.preventDefault();
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const el = dialogRef.current;
    if (!el || !el.contains(e.target as Node)) return; // from a portal child such as a popup menu
    const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.getClientRects().length > 0);
    if (!items.length) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === el)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };
}

export function Modal({ title, onClose, children, actions, width, headerExtra, describedBy, role = 'dialog', returnFocus }: ModalProps) {
  const downOnBackdrop = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onKeyDown = useModalKeyboard(dialogRef, onClose, returnFocus);

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget && !stopBehind(e);
      }}
      onMouseUp={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        ref={dialogRef}
        className="modal modal-sticky"
        style={width ? { width } : undefined}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          {headerExtra}
          <StopButton className="modal-stop" />
          <button type="button" className="btn ghost icon modal-x" onClick={onClose} title="Close (Esc)" aria-label="Close">
            <span aria-hidden>×</span>
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------------------------------------ dialogs

interface ConfirmReq {
  id: number;
  kind: 'confirm';
  title: string;
  message?: ReactNode;
  okLabel?: string;
  danger?: boolean;
  /** Start the focus on Cancel, so that a repeated Enter cannot confirm it at once.  A `danger` dialog does by itself. */
  focusCancel?: boolean;
  resolve(v: boolean): void;
}
interface TextReq {
  id: number;
  kind: 'text';
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  okLabel?: string;
  validate?(v: string): string | null;
  resolve(v: string | null): void;
}
/** One button of askChoice. */
export interface Choice<T extends string> {
  id: T;
  label: string;
  /** Drawn as a destructive (stop) button. */
  danger?: boolean;
}
interface ChoiceReq {
  id: number;
  kind: 'choice';
  title: string;
  message?: ReactNode | ((pick: (id: string) => void) => ReactNode);
  choices: Choice<string>[];
  danger?: boolean;
  resolve(v: string | null): void;
}
type DialogReq = ConfirmReq | TextReq | ChoiceReq;

const useDialogs = create<{ queue: DialogReq[] }>(() => ({ queue: [] }));
let dialogId = 1;

function push(req: DialogReq) {
  useDialogs.setState((s) => ({ queue: [...s.queue, req] }));
}
function pop() {
  useDialogs.setState((s) => ({ queue: s.queue.slice(1) }));
}

export function askConfirm(opts: { title: string; message?: ReactNode; okLabel?: string; danger?: boolean; focusCancel?: boolean }): Promise<boolean> {
  return new Promise((resolve) => push({ id: dialogId++, kind: 'confirm', ...opts, resolve }));
}

/**
 * A question with several answers plus Cancel, e.g. Save all / Discard / Cancel.  Resolves to the chosen id, or null
 * for Cancel, Escape, or the close button, so dismissing never picks a destructive answer.  The focus starts on the
 * first answer that is not `danger`, or on Cancel when there is none, or when the dialog itself is `danger`.  A message
 * with answers of its own is a function: it gets what picks one, and an autoFocus in it takes the focus.
 */
export function askChoice<T extends string>(opts: { title: string; message?: ReactNode | ((pick: (id: string) => void) => ReactNode); choices: Choice<T>[]; danger?: boolean }): Promise<T | null> {
  return new Promise((resolve) =>
    push({ id: dialogId++, kind: 'choice', ...opts, choices: opts.choices, resolve: (v) => resolve(v as T | null) }),
  );
}

export function askText(opts: {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  okLabel?: string;
  validate?(v: string): string | null;
}): Promise<string | null> {
  return new Promise((resolve) => push({ id: dialogId++, kind: 'text', ...opts, resolve }));
}

function TextDialog({ req }: { req: TextReq }) {
  const [value, setValue] = useState(req.initial ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const error = req.validate ? req.validate(value) : null;
  const ok = () => {
    if (error) return;
    req.resolve(value);
    pop();
  };
  const cancel = () => {
    req.resolve(null);
    pop();
  };
  return (
    <Modal
      title={req.title}
      onClose={cancel}
      width={440}
      actions={
        <>
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={ok} disabled={!!error}>
            {req.okLabel ?? 'OK'}
          </button>
        </>
      }
    >
      <div className="col">
        {req.label && (
          <label className="label" htmlFor={inputId}>
            {req.label}
          </label>
        )}
        <input
          ref={inputRef}
          id={inputId}
          className="input"
          value={value}
          placeholder={req.placeholder}
          aria-label={req.label ? undefined : req.title}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault(); // the focus goes back to the button that opened this: the same press must not click it
            ok();
          }}
        />
        {error && (
          <div id={`${inputId}-error`} className="hint text-stop slide-down" role="alert">
            <span aria-hidden>✕ </span>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}

function ConfirmDialog({ req }: { req: ConfirmReq }) {
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const descId = useId();
  const safe = req.focusCancel ?? req.danger;
  useEffect(() => (safe ? cancelRef.current : okRef.current)?.focus(), [safe]);
  const done = (v: boolean) => {
    req.resolve(v);
    pop();
  };
  return (
    <Modal
      title={req.title}
      onClose={() => done(false)}
      width={460}
      role={req.danger ? 'alertdialog' : 'dialog'}
      describedBy={req.message ? descId : undefined}
      actions={
        <>
          <button ref={cancelRef} className="btn" onClick={() => done(false)}>
            Cancel
          </button>
          <button ref={okRef} className={`btn ${req.danger ? 'stop' : 'primary'}`} onClick={() => done(true)}>
            {req.okLabel ?? 'OK'}
          </button>
        </>
      }
    >
      {req.message && (
        <div id={descId} style={{ color: 'var(--text-2)', overflowWrap: 'anywhere' }}>
          {req.message}
        </div>
      )}
    </Modal>
  );
}

function ChoiceDialog({ req }: { req: ChoiceReq }) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const descId = useId();
  const safeIndex = req.choices.findIndex((c) => !c.danger);
  const onCancel = req.danger || safeIndex < 0;
  useEffect(() => {
    if (!document.getElementById(descId)?.contains(document.activeElement)) firstRef.current?.focus();
  }, []);
  const done = (v: string | null) => {
    req.resolve(v);
    pop();
  };
  return (
    <Modal
      title={req.title}
      onClose={() => done(null)}
      width={500}
      role={req.danger ? 'alertdialog' : 'dialog'}
      describedBy={req.message ? descId : undefined}
      actions={
        <>
          <button ref={onCancel ? firstRef : undefined} className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          {req.choices.map((c, i) => (
            <button
              key={c.id}
              ref={!onCancel && i === safeIndex ? firstRef : undefined}
              className={`btn ${c.danger ? 'stop' : i === safeIndex ? 'primary' : ''}`}
              onClick={() => done(c.id)}
            >
              {c.label}
            </button>
          ))}
        </>
      }
    >
      {req.message && (
        <div id={descId} style={{ color: 'var(--text-2)', overflowWrap: 'anywhere' }}>
          {typeof req.message === 'function' ? req.message(done) : req.message}
        </div>
      )}
    </Modal>
  );
}

export function DialogHost() {
  const req = useDialogs((s) => s.queue[0]);
  if (!req) return null;
  if (req.kind === 'confirm') return <ConfirmDialog key={req.id} req={req} />;
  if (req.kind === 'choice') return <ChoiceDialog key={req.id} req={req} />;
  return <TextDialog key={req.id} req={req} />;
}
