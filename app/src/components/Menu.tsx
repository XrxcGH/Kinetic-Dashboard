// Popup menu (context menus, dropdowns).  Keyboard: arrows move, Enter / Space activate, Escape closes,
// typing a letter jumps to the next item starting with it.
//   <PopupMenu {...menuBelow(button)} items={[...]} onClose={...} />   (at the pointer: x={...} y={...})
//
// x / y are viewport coordinates as events and getBoundingClientRect give them (clientX, r.left); the menu converts
// them for the UI scale itself.  The DOM focus stays on the menu (or on the `header` input) and the item under the
// keyboard is announced with aria-activedescendant, so screen readers read each item while type-ahead keeps working.
// When the menu closes and the focus would be lost, it goes back to the element that had it when the menu opened
// (or to returnFocus() when that element is gone, for example after "Remove widget").
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { captureReturnFocus, focusIsLost, menuOpeners, restoreFocus } from '../lib/focus';
import { shortcutLabel } from '../lib/platform';
import { useOwnStop } from '../robot/ownStop';
import { StopButton } from '../robot/StopButton';
import { cssZoomFactor, useUiScale } from '../lib/uiScale';

export type MenuEntry =
  | {
      kind?: 'item';
      label: ReactNode;
      /** Plain text for type-ahead and aria (defaults to label when it is a string). */
      text?: string;
      onSelect(): void;
      disabled?: boolean;
      danger?: boolean;
      /**
       * Makes the item a menuitemcheckbox.  Alone, the ✓ shows in the icon slot; with `icon` also set, the icon
       * keeps its slot and the ✓ shows in a trailing .menu-check column (before the shortcut).
       */
      checked?: boolean;
      /** Written the Windows way ("Ctrl+Shift+S"); shown in the macOS form there ("⇧⌘S", lib/platform.ts). */
      shortcut?: string;
      desc?: ReactNode;
      icon?: ReactNode;
    }
  | { kind: 'sep' }
  | { kind: 'title'; label: ReactNode };

type MenuRect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

/** Where a menu opens, in viewport px. */
export interface MenuPlace {
  x: number;
  y: number;
  /** The button that opens it: the menu stays clear of it.  Without one, it opens at the pointer. */
  anchor?: MenuRect;
}

/** Under a button (above or beside it where there is no room). */
export function menuBelow(el: Element, gap = 4): MenuPlace {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  return { x: left, y: bottom + gap, anchor: { left, top, right, bottom } };
}

/** Distance from the window's edges, viewport px. */
const EDGE = 6;
/** Right after a menu opens, a click on an item is still meant for the button that opened it. */
const FRESH_MS = 300;
/** The same for the second click of a double click, which can be slow. */
const DOUBLE_MS = 1000;
/** A click that was meant for what was there before `since` (performance.now()).  detail: 0 from code or the keyboard, 2 for the second click of a double click. */
export const isStrayClick = (e: { detail: number }, since: number) => e.detail > 0 && performance.now() - since < (e.detail > 1 ? DOUBLE_MS : FRESH_MS);

/** The place of a menu of this size, in viewport px.  maxHeight: it scrolls. */
export function placeMenu({ x, y, anchor, width, height, vw, vh }: MenuPlace & { width: number; height: number; vw: number; vh: number }) {
  const left = Math.max(EDGE, Math.min(x, vw - width - EDGE));
  // A button that is scrolled out of the window cannot be covered.
  if (!anchor || anchor.bottom <= 0 || anchor.top >= vh) {
    y = Math.min(y, vh - EDGE);
    const below = vh - EDGE - y;
    const up = height > below && y - height >= EDGE;
    const max = !up && below >= vh / 2 ? below : vh - 2 * EDGE;
    const h = Math.min(height, max);
    return { left, top: up ? y - h : Math.max(EDGE, Math.min(y, vh - h - EDGE)), up, maxHeight: height > max ? max : undefined };
  }
  const below = vh - EDGE - y;
  const gap = Math.max(0, y - anchor.bottom);
  const above = anchor.top - gap - EDGE;
  if (height <= below) return { left, top: y, up: false, maxHeight: undefined };
  if (height <= above) return { left, top: anchor.top - gap - height, up: true, maxHeight: undefined };
  // A menu near the top (the menu bar) keeps its place and scrolls.
  if (below < vh / 2 && height <= vh - 2 * EDGE) {
    const right = anchor.right + gap;
    const side = right + width <= vw - EDGE ? right : anchor.left - gap - width;
    if (side >= EDGE) return { left: side, top: Math.max(EDGE, Math.min(anchor.top, vh - EDGE - height)), up: false, maxHeight: undefined };
  }
  const up = above > below;
  return { left, top: up ? EDGE : y, up, maxHeight: up ? above : below };
}

export interface PopupMenuProps extends MenuPlace {
  items: MenuEntry[];
  onClose(): void;
  /** Accessible name of the menu. */
  label?: string;
  minWidth?: number;
  /** Extra content above the items (e.g. a search box).  Arrow keys from it move into the list. */
  header?: ReactNode;
  footer?: ReactNode;
  /**
   * Where the focus goes on close when the element that opened the menu is gone (an item removed the widget or
   * the tab it was opened from).  Without it, the focus goes to the page content.
   */
  returnFocus?: () => HTMLElement | null | undefined;
}

/** An enabled item (not a title or a separator). */
const isSelectable = (i: MenuEntry) => (i.kind ?? 'item') === 'item' && !(i as { disabled?: boolean }).disabled;
const firstSelectable = (items: MenuEntry[]) => items.findIndex(isSelectable);

/** Marks a menu that has more items below its edge (the fade in overlays.css). */
function markMore(el: HTMLElement): void {
  el.toggleAttribute('data-more-below', el.scrollHeight - el.clientHeight - el.scrollTop > 6);
}

export function PopupMenu({ x, y, anchor, items, onClose, label, minWidth, header, footer, returnFocus }: PopupMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // Read during the first render, before this menu takes the focus.
  const [opener] = useState(captureReturnFocus);
  const scale = useUiScale((s) => s.cssZoom);
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  // Viewport px -> CSS px (only differs from 1 in a plain browser, where the UI scale is CSS zoom).
  const [pos, setPos] = useState(() => {
    const z = cssZoomFactor();
    return { left: x / z, top: y / z, up: false, maxHeight: undefined as number | undefined };
  });
  const [openedAt] = useState(() => performance.now());
  const [focus, setFocus] = useState(() => firstSelectable(items));
  // Keyboard mode: the focused item shows a 3:1 ring.  On when opened from the keyboard or an arrow key is used,
  // off again as soon as the pointer moves over the menu.
  const [kbd, setKbd] = useState(() => {
    try {
      return !!opener?.matches(':focus-visible');
    } catch {
      return false;
    }
  });

  // A menu over the STOP button has one of its own at its foot, where it moves no item.
  const ownStop = useOwnStop(ref);

  // Keep inside the viewport.  Measured with the menu at the origin, so a menu near the right edge is not squeezed
  // before it is measured; then converted from viewport px to CSS px (divided by the CSS zoom), which is what
  // left / top / max-height are in.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.maxHeight = 'none';
    // offsetWidth / offsetHeight, not getBoundingClientRect: the pop-in animation scales the menu on this frame.
    const z = cssZoomFactor();
    const p = placeMenu({ x, y, anchor, width: el.offsetWidth * z, height: el.offsetHeight * z, vw: window.innerWidth, vh: window.innerHeight });
    const next = { left: p.left / z, top: p.top / z, up: p.up, maxHeight: p.maxHeight != null ? p.maxHeight / z : undefined };
    // Write the result back at once: React skips style values that did not change, so the measuring reset above
    // must not be left behind when the position is the same as before.
    el.style.left = `${next.left}px`;
    el.style.top = `${next.top}px`;
    el.style.maxHeight = next.maxHeight != null ? `${next.maxHeight}px` : '';
    setPos(next);
    el.classList.toggle('menu-up', p.up); // now, for the check
    ownStop.check();
    markMore(el);
  }, [x, y, anchor, items.length, scale, ownStop.needed, ownStop.check]);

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

  // Remember the opener (dialogs opened from an item return the focus there), and give the focus back on close.
  // The node is read at mount: on unmount ref.current is already null.  The focus is left alone when it already
  // moved somewhere deliberate (the menu bar's next menu, a dialog's field, a clicked control).
  useEffect(() => {
    const el = ref.current;
    if (el && opener) menuOpeners.set(el, opener);
    return () => {
      if (focusIsLost(el)) restoreFocus(opener, () => returnFocusRef.current?.());
    };
  }, [opener]);

  useEffect(() => {
    if (!header) ref.current?.focus();
  }, [header]);

  // When the items change (search filter), focus the first selectable one.
  useEffect(() => {
    setFocus(firstSelectable(items));
  }, [items]);

  const selectable = items.map((i, idx) => (isSelectable(i) ? idx : -1)).filter((i) => i >= 0);

  const move = (dir: number) => {
    if (!selectable.length) return;
    const cur = selectable.indexOf(focus);
    const next = cur < 0 ? (dir > 0 ? 0 : selectable.length - 1) : (cur + dir + selectable.length) % selectable.length;
    setFocus(selectable[next]);
  };

  const activate = (idx: number) => {
    const it = items[idx];
    if (!it || !isSelectable(it)) return;
    const item = it as Extract<MenuEntry, { onSelect(): void }>;
    onClose();
    item.onSelect();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setKbd(true);
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setKbd(true);
      move(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setKbd(true);
      setFocus(selectable[0] ?? -1);
    } else if (e.key === 'End') {
      e.preventDefault();
      setKbd(true);
      setFocus(selectable[selectable.length - 1] ?? -1);
    } else if (e.key === 'Enter' || (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT')) {
      e.preventDefault();
      if (focus >= 0 && !e.repeat) activate(focus); // not the held key that opened it
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key.length === 1 && (e.target as HTMLElement).tagName !== 'INPUT' && /\S/.test(e.key)) {
      setKbd(true);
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

  const itemId = (idx: number) => `${menuId}-i${idx}`;
  const activeId = focus >= 0 && selectable.includes(focus) ? itemId(focus) : undefined;

  return createPortal(
    <div
      ref={ref}
      className={`menu${pos.up ? ' menu-up' : ''}${kbd ? ' menu-kbd' : ''}`}
      role="menu"
      aria-label={label}
      aria-activedescendant={header ? undefined : activeId}
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top, position: 'fixed', minWidth, maxHeight: pos.maxHeight }}
      onKeyDown={onKeyDown}
      onMouseMove={() => {
        if (kbd) setKbd(false);
      }}
      onContextMenu={(e) => e.preventDefault()}
      onScroll={(e) => markMore(e.currentTarget)}
    >
      {header}
      {items.map((it, idx) => {
        if (it.kind === 'sep') return <div key={`s${idx}`} className="menu-sep" role="separator" />;
        if (it.kind === 'title')
          return (
            <div key={`t${idx}`} className="menu-title" role="presentation">
              {it.label}
            </div>
          );
        return (
          <button
            key={`i${idx}`}
            id={itemId(idx)}
            data-idx={idx}
            type="button"
            role={it.checked != null ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={it.checked != null ? it.checked : undefined}
            aria-disabled={it.disabled || undefined}
            className={`menu-item ${focus === idx ? 'focus' : ''} ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onMouseEnter={() => setFocus(idx)}
            onClick={(e) => {
              if (isStrayClick(e, openedAt)) return;
              activate(idx);
            }}
            tabIndex={-1}
          >
            <span className="menu-icon" aria-hidden>
              {it.checked != null && it.icon == null ? (it.checked ? '✓' : '') : it.icon ?? ''}
            </span>
            <span className="menu-label">
              {it.label}
              {it.desc && <span className="menu-desc">{it.desc}</span>}
            </span>
            {it.checked != null && it.icon != null && (
              <span className="menu-check" aria-hidden>
                {it.checked ? '✓' : ''}
              </span>
            )}
            {/* Spaces around the plus before an arrow: at this size "+←" reads as one mark. */}
            {it.shortcut && <span className="menu-shortcut">{shortcutLabel(it.shortcut).replace(/\+(?=[←→])/, ' + ')}</span>}
          </button>
        );
      })}
      {footer}
      {ownStop.needed && <StopButton className="menu-stop" role="menuitem" />}
    </div>,
    document.body,
  );
}

/** Small hook for menus opened from a button or a right-click.  Coordinates are viewport px (PopupMenu converts). */
export function useMenu() {
  const [at, setAt] = useState<MenuPlace | null>(null);
  return {
    at,
    openAt(place: MenuPlace) {
      setAt(place);
    },
    openBelow(el: HTMLElement) {
      setAt(menuBelow(el));
    },
    close() {
      setAt(null);
    },
  };
}
