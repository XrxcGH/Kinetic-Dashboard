// The dashboard's menu bar: Layout, Edit, View, Help.  Each menu is a rounded popover (icon, label, shortcut).
// Keyboard: one menu button is in the Tab order; Left / Right (Home / End) move between the menus (also while one is
// open), Down / Enter / Space open one, Escape closes it and returns to its button.  While a menu is open, pointing
// at another menu button switches to it.
import { useRef, useState } from 'react';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { DashIcon } from './icons';

export interface MenuDef {
  id: string;
  label: string;
  /** Built when the menu opens, so check marks and disabled states are current. */
  items(): MenuEntry[];
}

export function MenuBar({ menus, label = 'Dashboard menu' }: { menus: MenuDef[]; label?: string }) {
  const [open, setOpen] = useState<{ id: string; x: number; y: number; items: MenuEntry[] } | null>(null);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  // A click on the button of the open menu first closes it (pointer down outside the popover); do not reopen it.
  const justClosed = useRef<{ id: string; at: number } | null>(null);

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

  return (
    <div
      className="dash-menus"
      role="menubar"
      aria-label={label}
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
          tabIndex={m.id === tabStop ? 0 : -1}
          onFocus={() => setActive(m.id)}
          className={`dash-menu-btn${open?.id === m.id ? ' open' : ''}`}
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
          {m.label}
          <DashIcon name="caret" size={12} className="dash-menu-caret" />
        </button>
      ))}
      {open && (
        <PopupMenu
          key={open.id}
          x={open.x}
          y={open.y}
          items={open.items}
          label={menus.find((m) => m.id === open.id)?.label}
          minWidth={280}
          onClose={() => close(true)}
        />
      )}
    </div>
  );
}
