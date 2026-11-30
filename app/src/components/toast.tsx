// Toast notifications.  notify('Saved', 'ok') from anywhere (no React needed); <ToastHost/> is mounted once in App.
// At most 4 toasts are shown; they slide in and out.
import { create } from 'zustand';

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
}

interface ToastState {
  toasts: Toast[];
}

const useToasts = create<ToastState>(() => ({ toasts: [] }));
let nextId = 1;

export interface NotifyOptions {
  title?: string;
  action?: ToastAction;
  /** ms before it disappears (default 4 s, errors 8 s).  0 = stays until closed. */
  timeoutMs?: number;
}

export function notify(text: string, kind: ToastKind = 'info', opts: NotifyOptions = {}): number {
  const id = nextId++;
  const toast: Toast = { id, kind, text, title: opts.title, action: opts.action };
  useToasts.setState((s) => ({ toasts: [...s.toasts.filter((t) => !t.leaving).slice(-3), toast] }));
  const timeout = opts.timeoutMs ?? (kind === 'err' ? 8000 : opts.action ? 9000 : 4000);
  if (timeout > 0) window.setTimeout(() => dismissToast(id), timeout);
  return id;
}

export function dismissToast(id: number) {
  // Slide out, then remove.
  useToasts.setState((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
  window.setTimeout(() => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 200);
}

/** Shows an error toast for a rejected promise / failed ResultMsg. */
export function notifyError(prefix: string, e: unknown) {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
  notify(`${prefix}: ${msg}`, 'err');
}

export function ToastHost() {
  const toasts = useToasts((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind === 'info' ? '' : t.kind} ${t.leaving ? 'leaving' : ''}`}>
          <div className="toast-body">
            {t.title && <div className="toast-title">{t.title}</div>}
            {t.text}
            {t.action && (
              <div style={{ marginTop: 8 }}>
                <button
                  className="btn small primary"
                  onClick={() => {
                    t.action!.onClick();
                    dismissToast(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              </div>
            )}
          </div>
          <button className="toast-close" onClick={() => dismissToast(t.id)} title="Close">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
