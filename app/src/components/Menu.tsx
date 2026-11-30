// Popup menu (context menus, dropdowns).  Keyboard: arrows move, Enter / Space activate, Escape closes,
// typing a letter jumps to the next item starting with it.
//   <PopupMenu x={...} y={...} items={[...]} onClose={...} />
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type MenuEntry =
  | {
      kind?: 'item';
      label: ReactNode;
      /** Plain text for type-ahead and aria (defaults to label when it is a string). */
      text?: string;
      onSelect(): void;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
      shortcut?: string;
      desc?: ReactNode;
      icon?: ReactNode;
    }
  | { kind: 'sep' }
  | { kind: 'title'; label: ReactNode };

export interface PopupMenuProps {
  x: number;
  y: number;
  items: MenuEntry[];
  onClose(): void;
  /** Accessible name of the menu. */
  label?: string;
  minWidth?: number;
  /** Extra content above the items (e.g. a search box).  Arrow keys from it move into the list. */
  header?: ReactNode;
  footer?: ReactNode;
}

export function PopupMenu({ x, y, items, onClose, label, minWidth, header, footer }: PopupMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [focus, setFocus] = useState(() => items.findIndex((i) => (i.kind ?? 'item') === 'item' && !(i as { disabled?: boolean }).disabled));

  // Keep inside the viewport.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setPos({
      left: Math.max(6, Math.min(x, vw - r.width - 6)),
      top: y + r.height > vh - 6 ? Math.max(6, Math.min(y - r.height, vh - r.height - 6)) : y,
    });
  }, [x, y, items.length]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onBlur = () => onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [onClose]);

  useEffect(() => {
    if (!header) ref.current?.focus();
  }, [header]);

  // When the items change (search filter), focus the first selectable one.
  useEffect(() => {
    setFocus(items.findIndex((i) => (i.kind ?? 'item') === 'item' && !(i as { disabled?: boolean }).disabled));
  }, [items]);

  const selectable = items.map((i, idx) => ((i.kind ?? 'item') === 'item' && !(i as { disabled?: boolean }).disabled ? idx : -1)).filter((i) => i >= 0);

  const move = (dir: number) => {
    if (!selectable.length) return;
    const cur = selectable.indexOf(focus);
    const next = cur < 0 ? (dir > 0 ? 0 : selectable.length - 1) : (cur + dir + selectable.length) % selectable.length;
    setFocus(selectable[next]);
  };

  const activate = (idx: number) => {
    const it = items[idx];
    if (!it || (it.kind ?? 'item') !== 'item') return;
    const item = it as Extract<MenuEntry, { onSelect(): void }>;
    if (item.disabled) return;
    onClose();
    item.onSelect();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocus(selectable[0] ?? -1);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocus(selectable[selectable.length - 1] ?? -1);
    } else if (e.key === 'Enter' || (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT')) {
      e.preventDefault();
      if (focus >= 0) activate(focus);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key.length === 1 && (e.target as HTMLElement).tagName !== 'INPUT' && /\S/.test(e.key)) {
      const k = e.key.toLowerCase();
      const start = selectable.indexOf(focus);
      for (let n = 1; n <= selectable.length; n++) {
        const idx = selectable[(start + n) % selectable.length];
        const it = items[idx] as { text?: string; label: ReactNode };
        const text = it.text ?? (typeof it.label === 'string' ? it.label : '');
        if (text.toLowerCase().startsWith(k)) {
          setFocus(idx);
          break;
        }
      }
    }
  };

  useEffect(() => {
    if (focus < 0) return;
    const el = ref.current?.querySelector<HTMLElement>(`[data-idx="${focus}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [focus]);

  return createPortal(
    <div
      ref={ref}
      className="menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top, position: 'fixed', minWidth }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {header}
      {items.map((it, idx) => {
        if (it.kind === 'sep') return <div key={`s${idx}`} className="menu-sep" role="separator" />;
        if (it.kind === 'title')
          return (
            <div key={`t${idx}`} className="menu-title">
              {it.label}
            </div>
          );
        return (
          <button
            key={`i${idx}`}
            data-idx={idx}
            type="button"
            role={it.checked != null ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={it.checked != null ? it.checked : undefined}
            className={`menu-item ${focus === idx ? 'focus' : ''} ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onMouseEnter={() => setFocus(idx)}
            onClick={() => activate(idx)}
            tabIndex={-1}
          >
            <span className="menu-icon" aria-hidden>
              {it.checked != null ? (it.checked ? '✓' : '') : it.icon ?? ''}
            </span>
            <span className="menu-label">
              {it.label}
              {it.desc && <span className="menu-desc">{it.desc}</span>}
            </span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          </button>
        );
      })}
      {footer}
    </div>,
    document.body,
  );
}

/** Small hook for menus opened from a button or a right-click. */
export function useMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return {
    at,
    openAt(x: number, y: number) {
      setAt({ x, y });
    },
    openBelow(el: HTMLElement) {
      const r = el.getBoundingClientRect();
      setAt({ x: r.left, y: r.bottom + 4 });
    },
    close() {
      setAt(null);
    },
  };
}
