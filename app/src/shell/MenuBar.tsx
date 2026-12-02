// A row of menu buttons (role="menubar"), each opening a rounded popover of items (icon, label, shortcut).  Used by the
// title bar (File, Edit, View, Robot, and Help; variant "titlebar") and, until its menus move there, by the Dashboard
// (variant "dashboard", with a caret on each button).
// Keyboard: one menu button is in the Tab order; Left / Right (Home / End) move between the menus (also while one is
// open), Down / Enter / Space open one, Escape closes it and returns to its button.  While a menu is open, pointing
// at another menu button switches to it.  The title bar can open a menu by id (Alt+letter) with `openId`, and hears
// every open and close through `onOpenChange`.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { DashIcon } from '../dashboard/icons';

export interface MenuDef {
  id: string;
  label: string;
  /** Built when the menu opens, so check marks and disabled states are current. */
  items(): MenuEntry[];
}

export interface MenuBarProps {
  menus: MenuDef[];
  /** Accessible name of the menubar. */
  label?: string;
  /** "titlebar": no caret, the title bar's button style.  Default "dashboard". */
  variant?: 'dashboard' | 'titlebar';
  className?: string;
  /** What a menu button shows (the title bar underlines the access letter); defaults to the menu's label. */
  labelFor?(id: string): ReactNode;
  /** aria-keyshortcuts of a menu button (for example "Alt+F"). */
  keyShortcutFor?(id: string): string | undefined;
  /**
   * The menu to open.  When it changes to an id, that menu opens (its button takes the focus); when it changes to
   * null, an open menu closes.  Keep it in step with onOpenChange.
   */
  openId?: string | null;
  /** Called with the id of the menu that opened, or null when the open menu closed. */
  onOpenChange?(id: string | null): void;
  /** The focus entered the menubar from `from` (outside it, or null). */
  onFocusEnter?(from: Element | null): void;
  /** Makes the whole menubar inert (a modal dialog is open); an open menu closes. */
  inert?: boolean;
  /** Smallest popover width (CSS px). */
  minWidth?: number;
}

export function MenuBar({
  menus,
  label = 'Dashboard menu',
  variant = 'dashboard',
  className,
  labelFor,
  keyShortcutFor,
  openId,
  onOpenChange,
  onFocusEnter,
  inert = false,
  minWidth = 280,
}: MenuBarProps) {
  const [open, setOpen] = useState<{ id: string; x: number; y: number; items: MenuEntry[] } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  // A click on the button of the open menu first closes it (pointer down outside the popover); do not reopen it.
  const justClosed = useRef<{ id: string; at: number } | null>(null);
  const titlebar = variant === 'titlebar';

  const show = (id: string) => {
    const def = menus.find((m) => m.id === id);
    const el = buttons.current[id];
    if (!def || !el) return;
    const r = el.getBoundingClientRect();
    setOpen({ id, x: r.left, y: r.bottom + 6, items: def.items() });
  };

  const openRef = useRef(open);
  openRef.current = open;

  const close = (refocus: boolean) => {
    const cur = openRef.current;
    if (!cur) return;
    justClosed.current = { id: cur.id, at: performance.now() };
    setOpen(null);
    if (refocus) buttons.current[cur.id]?.focus();
  };

  // Roving focus: one menu button is in the Tab order (the last one used); arrows, Home, and End move between them.
  const [active, setActive] = useState(menus[0]?.id ?? '');
  const tabStop = menus.some((m) => m.id === active) ? active : menus[0]?.id;

  const focusMenu = (id: string, openIt: boolean) => {
    setActive(id);
    buttons.current[id]?.focus();
    if (openIt) show(id);
  };

  const step = (from: string, dir: number | 'first' | 'last', openIt: boolean) => {
    const i = menus.findIndex((m) => m.id === from);
    const next = dir === 'first' ? menus[0] : dir === 'last' ? menus[menus.length - 1] : menus[(i + dir + menus.length) % menus.length];
    if (next) focusMenu(next.id, openIt);
  };

  // Tell the owner about every open and close (the title bar turns its drag region off while a menu is open).
  const shownId = open?.id ?? null;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(shownId);
  }, [shownId]);

  // Requests from the owner: open a menu by id (Alt+letter), or close the open one.  Only a new request runs this;
  // the menus and helpers are read fresh inside.
  useEffect(() => {
    if (openId === undefined) return;
    const cur = openRef.current;
    if (openId === null) {
      if (cur) close(false);
    } else if (cur?.id !== openId && menus.some((m) => m.id === openId)) {
      focusMenu(openId, true);
    }
  }, [openId]);

  // A modal dialog took over: close the open menu and keep the buttons out of reach.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (inert) {
      el.setAttribute('inert', '');
      if (openRef.current) close(false);
    } else el.removeAttribute('inert');
  }, [inert]);

  return (
    <div
      ref={rootRef}
      className={`${titlebar ? 'tb-menubar' : 'dash-menus'}${className ? ' ' + className : ''}`}
      role="menubar"
      aria-label={label}
      onFocus={(e) => {
        const from = e.relatedTarget as Element | null;
        if (!from || !e.currentTarget.contains(from)) onFocusEnter?.(from);
      }}
      onKeyDown={(e) => {
        // Arrow keys pressed inside an open popover arrive here (React events cross the portal).
        if (!open || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        e.stopPropagation();
        step(open.id, e.key === 'ArrowRight' ? 1 : -1, true);
      }}
    >
      {menus.map((m) => (
        <button
          key={m.id}
          ref={(el) => {
            buttons.current[m.id] = el;
          }}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.id === m.id}
          aria-keyshortcuts={keyShortcutFor?.(m.id)}
          // A custom label (an underlined access letter) is split into parts; the name stays the plain label.
          aria-label={labelFor ? m.label : undefined}
          data-menu-id={m.id}
          tabIndex={m.id === tabStop ? 0 : -1}
          onFocus={() => setActive(m.id)}
          className={`${titlebar ? 'tb-menu-btn' : 'dash-menu-btn'}${open?.id === m.id ? ' open' : ''}`}
          onClick={() => {
            const jc = justClosed.current;
            if (jc && jc.id === m.id && performance.now() - jc.at < 300) return;
            show(m.id);
          }}
          onMouseEnter={() => {
            if (open && open.id !== m.id) show(m.id);
          }}
          onKeyDown={(e) => {
            if (open) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              show(m.id);
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              e.stopPropagation();
              step(m.id, e.key === 'ArrowRight' ? 1 : -1, false);
            } else if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              step(m.id, e.key === 'Home' ? 'first' : 'last', false);
            }
          }}
        >
          {labelFor ? labelFor(m.id) : m.label}
          {!titlebar && <DashIcon name="caret" size={12} className="dash-menu-caret" />}
        </button>
      ))}
      {open && (
        <PopupMenu
          key={open.id}
          x={open.x}
          y={open.y}
          items={open.items}
          label={menus.find((m) => m.id === open.id)?.label}
          minWidth={minWidth}
          onClose={() => close(true)}
        />
      )}
    </div>
  );
}
