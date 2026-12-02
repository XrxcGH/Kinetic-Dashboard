// The title bar's shared state (TITLEBAR-SPEC section 4.1): the active page's contribution (its own menu items, the Add
// widget action, and the center "layout" segment), whether a title bar menu is open (the whole bar stops being a drag
// region then), the window state, and the return target (where the focus goes back to from the menus).
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { MenuEntry } from '../../components/Menu';
import type { WindowState } from '@shared/ipc';

export type MenuId = 'file' | 'edit' | 'view' | 'robot' | 'help';

/** The menus in the order the title bar shows them, with their labels and access letters (Alt+letter). */
export const MENU_ORDER: { id: MenuId; label: string; key: string }[] = [
  { id: 'file', label: 'File', key: 'f' },
  { id: 'edit', label: 'Edit', key: 'e' },
  { id: 'view', label: 'View', key: 'v' },
  { id: 'robot', label: 'Robot', key: 'r' },
  { id: 'help', label: 'Help', key: 'h' },
];

export interface PageContribution {
  /** Built when the menu opens (same rule as MenuDef.items) so check marks are current. */
  menus?: Partial<Record<MenuId, () => MenuEntry[]>>;
  /** Title line for this page's items inside each menu, e.g. 'Layout "Match day"'. */
  heading?: Partial<Record<MenuId, string>>;
  /** Shows the Add widget quick action and runs it. */
  addWidget?: () => void;
  /** Center segment 3 (Dashboard: the layout name). */
  context?: string;
}

interface TitleBarState {
  /** The page whose contribution is used (only the active page registers; pages mount one at a time). */
  pageId: string | null;
  /** The contribution, read when a menu opens (the hook keeps it current without re-registering). */
  contribution: { current: PageContribution } | null;
  /** Render-relevant parts of the contribution. */
  context: string | null;
  hasAddWidget: boolean;
  /** A title bar menu or popover is open. */
  menuOpen: boolean;
  /** The app window's state ({ frame: 'native', … } in a plain browser). */
  windowState: WindowState;
  /** Where the focus came from when it entered the title bar (cleared when it leaves for somewhere else). */
  returnTarget: HTMLElement | null;
}

export const useTitleBar = create<TitleBarState>(() => ({
  pageId: null,
  contribution: null,
  context: null,
  hasAddWidget: false,
  menuOpen: false,
  windowState: { frame: 'native', maximized: false, fullScreen: false, focused: true },
  returnTarget: null,
}));

/**
 * Registers the page's title bar contribution while it is mounted.  The hook keeps `c` in a ref, so the page never has
 * to memoize its closures; the center text and the Add widget action update when they change.
 */
export function useTitleBarContribution(pageId: string, c: PageContribution): void {
  const ref = useRef(c);
  ref.current = c;

  useEffect(() => {
    useTitleBar.setState({ pageId, contribution: ref });
    return () => {
      if (useTitleBar.getState().contribution === ref) useTitleBar.setState({ pageId: null, contribution: null, context: null, hasAddWidget: false });
    };
  }, [pageId]);

  const context = c.context ?? null;
  const hasAddWidget = !!c.addWidget;
  useEffect(() => {
    if (useTitleBar.getState().contribution === ref) useTitleBar.setState({ context, hasAddWidget });
  }, [pageId, context, hasAddWidget]);
}

/** The active page's contribution right now (null when the page has none). */
export function currentContribution(): PageContribution | null {
  return useTitleBar.getState().contribution?.current ?? null;
}
