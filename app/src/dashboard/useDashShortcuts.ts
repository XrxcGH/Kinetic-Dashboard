// The Dashboard page's keyboard shortcuts (the list in dialogs.tsx SHORTCUTS).  The handler is installed once; it reads
// the page's latest callbacks through `live`.
import { useEffect, type MutableRefObject } from 'react';
import { activeTab, copyWidgets, redo, saveNow, selectTab, setLocked, setSelection, undo, useLayout } from './layoutStore';
import { currentOpModeKey } from './robotEvents';
import { exportLayoutFile, openLayoutFile } from './layoutFiles';
import type { SidePanelTab } from './SidePanel';
import { notify } from '../components/toast';

/** What the shortcuts call on the page (read through a ref, so the handler always sees the current page). */
export interface DashShortcutActions {
  togglePanelTab(t: SidePanelTab, focusSearch?: boolean): void;
  /** Ctrl+D: the Download from robot dialog. */
  openLoadRobot(): void;
  /** ?: the shortcut list. */
  openShortcuts(): void;
  paste(): void;
  /** Delete: removes the widgets and keeps the keyboard focus on the grid. */
  removeWidgets(tabId: string, ids: string[]): void;
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

/** true when the user has highlighted text (Ctrl+C / Ctrl+A then work on the text, not on the widgets). */
function hasTextSelection() {
  const s = window.getSelection?.();
  return !!s && !s.isCollapsed && s.toString().trim() !== '';
}

export function useDashShortcuts(live: MutableRefObject<DashShortcutActions>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-backdrop, .menu')) return; // a dialog or menu has the keyboard
      if (isTyping(e)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const st = useLayout.getState();
      const t = activeTab();
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (ctrl && k === 's' && e.shiftKey) {
        e.preventDefault();
        void exportLayoutFile();
      } else if (ctrl && k === 's') {
        e.preventDefault();
        void saveNow(false);
      } else if (ctrl && k === 'o') {
        e.preventDefault();
        void openLayoutFile();
      } else if (ctrl && k === 'd') {
        e.preventDefault();
        live.current.openLoadRobot();
      } else if (ctrl && k === 'c' && st.selection.length && t && !hasTextSelection()) {
        // Highlighted text (in a Log or Telemetry widget, say) is copied by the browser as usual.
        e.preventDefault();
        copyWidgets(t.id, st.selection);
      } else if (ctrl && k === 'v' && t) {
        e.preventDefault();
        live.current.paste();
      } else if (ctrl && k === 'a' && !st.locked && t && !hasTextSelection()) {
        e.preventDefault();
        setSelection(t.widgets.map((w) => w.id));
      } else if (/^[1-9]$/.test(e.key) && !e.altKey) {
        const target = st.layout.tabs[parseInt(e.key, 10) - 1];
        if (target) {
          e.preventDefault();
          selectTab(target.id, true, currentOpModeKey());
        }
      } else if (ctrl || e.altKey) {
        return;
      } else if (k === 'e' || k === 'l') {
        e.preventDefault();
        const next = !st.locked;
        setLocked(next);
        notify(next ? 'Layout locked. Press L to unlock it.' : 'Layout unlocked. Drag title bars to move, edges to resize.', 'info', { timeoutMs: 1800 });
      } else if (k === 't') {
        e.preventDefault();
        live.current.togglePanelTab('topics');
      } else if (k === 'a') {
        e.preventDefault();
        live.current.togglePanelTab('widgets', true);
      } else if (e.key === '?') {
        e.preventDefault();
        live.current.openShortcuts();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !st.locked && st.selection.length && t) {
        e.preventDefault();
        live.current.removeWidgets(t.id, st.selection);
      } else if (e.key === 'Escape') {
        if (st.selection.length) setSelection([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // Installed once: the handler reads the page through `live`.
  }, []);
}
