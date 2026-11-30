// Modal dialog + promise-based confirm / prompt dialogs.
//   <Modal title="..." onClose={...} actions={<button/>}>...</Modal>
//   if (await askConfirm({ title: 'Delete tab?', message: '...', danger: true })) ...
//   const name = await askText({ title: 'Rename', initial: 'Tab 1' });   // null when cancelled
// <DialogHost/> is mounted once in App.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';

export interface ModalProps {
  title: ReactNode;
  onClose(): void;
  children: ReactNode;
  actions?: ReactNode;
  width?: number | string;
  /** Extra element in the header, right of the title. */
  headerExtra?: ReactNode;
}

export function Modal({ title, onClose, children, actions, width, headerExtra }: ModalProps) {
  const downOnBackdrop = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div className="modal" style={width ? { width } : undefined} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          {headerExtra}
          <button className="btn ghost icon modal-x" onClick={onClose} title="Close (Esc)">
            ×
          </button>
        </div>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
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
type DialogReq = ConfirmReq | TextReq;

const useDialogs = create<{ queue: DialogReq[] }>(() => ({ queue: [] }));
let dialogId = 1;

function push(req: DialogReq) {
  useDialogs.setState((s) => ({ queue: [...s.queue, req] }));
}
function pop() {
  useDialogs.setState((s) => ({ queue: s.queue.slice(1) }));
}

export function askConfirm(opts: { title: string; message?: ReactNode; okLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => push({ id: dialogId++, kind: 'confirm', ...opts, resolve }));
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
        {req.label && <div className="label">{req.label}</div>}
        <input
          ref={inputRef}
          className="input"
          value={value}
          placeholder={req.placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') ok();
          }}
        />
        {error && <div className="hint text-stop">{error}</div>}
      </div>
    </Modal>
  );
}

function ConfirmDialog({ req }: { req: ConfirmReq }) {
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => okRef.current?.focus(), []);
  const done = (v: boolean) => {
    req.resolve(v);
    pop();
  };
  return (
    <Modal
      title={req.title}
      onClose={() => done(false)}
      width={460}
      actions={
        <>
          <button className="btn" onClick={() => done(false)}>
            Cancel
          </button>
          <button ref={okRef} className={`btn ${req.danger ? 'stop' : 'primary'}`} onClick={() => done(true)}>
            {req.okLabel ?? 'OK'}
          </button>
        </>
      }
    >
      {req.message && <div style={{ color: 'var(--text-2)' }}>{req.message}</div>}
    </Modal>
  );
}

export function DialogHost() {
  const req = useDialogs((s) => s.queue[0]);
  if (!req) return null;
  return req.kind === 'confirm' ? <ConfirmDialog key={req.id} req={req} /> : <TextDialog key={req.id} req={req} />;
}
