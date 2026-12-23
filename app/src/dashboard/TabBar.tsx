// Dashboard tab strip (the purple bar on top of the canvas): pill tabs with a mode tag (left out when the name already
// says the mode, tabChip.ts) and a menu button.  Select with a click or the arrow keys, rename with a double-click or F2,
// reorder by dragging (or Alt+arrow), and open the tab's menu (its button, a right-click, or the menu key) for the mode
// (automatic tab switching), duplicate, export, and Delete tab (with its confirmation).  While the layout is locked the
// strip has no editing controls: no menu buttons, no + button, and no renaming, reordering, or deleting; the menu keeps
// the mode and export.  When the tabs do not fit, the menu buttons are left out; if they still do not fit, the strip
// fades at the hidden side and shows scroll arrows.
// The page's tools (Auto tabs, Lock, Saved, and the side-panel toggle) sit at the right end, outside the tab list, in
// a "Dashboard tools" group that gives way by levels (useFitLevel) instead of clipping.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { DashboardTab, TabMode } from './types';
import {
  TAB_MODES,
  addTab,
  deleteTab,
  duplicateTab,
  ensureUnlocked,
  exportTabJson,
  moveTab,
  renameTab,
  selectTab,
  setTabMode,
  useLayout,
} from './layoutStore';
import { currentOpModeKey } from './robotEvents';
import { prefersReducedMotion, scrollBehavior } from '../lib/a11y';
import { DashIcon } from './icons';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { IS_MAC, shortcutLabel } from '../lib/platform';
import { plural } from '../lib/text';
import { saveTextFile } from '../lib/files';
import { useFitLevel } from '../shell/useFitLevel';
import { MODE_TAG, showModeChip } from './tabChip';

/** The words read for a tab's mode (the tag is short; the name says when the tab opens). */
const MODE_SPOKEN: Record<TabMode, string> = { none: '', auto: 'Autonomous', teleop: 'TeleOp', testing: 'Testing', disabled: 'Setup, when no OpMode runs' };
/** Width a tab's menu button takes (button plus gap); compact tabs and a locked layout leave it out. */
const MENU_W = 30;

/** Id of the grid panel that every dashboard tab controls (DashboardPage renders it). */
export const DASH_GRID_PANEL_ID = 'dash-grid-panel';
export const dashTabId = (id: string) => `dash-tab-${id}`;

/**
 * How compact the tools at the right end of the strip are (0 = full).  1: Lock is icon-only.  2: Saved is an icon
 * ("Not saved" keeps its words).  3: Auto tabs keeps its switch and pause mark but no label.  Read it with
 * useDashToolsLevel() inside `tools`.
 */
export const DASH_TOOLS_MAX_LEVEL = 3;
const DashToolsLevel = createContext(0);
export const useDashToolsLevel = () => useContext(DashToolsLevel);

/**
 * Width the tools need as they are now.  The group takes the strip's free space as its first tool's auto margin
 * (dashboard.css), so that margin is left out.
 */
function toolsContentWidth(el: HTMLElement | null): number {
  if (!el) return 0;
  const first = el.firstElementChild;
  const free = first ? parseFloat(getComputedStyle(first).marginLeft) || 0 : 0;
  return el.scrollWidth - free;
}

/** Asks for a name and adds an empty tab (the + button, the Edit menu, and the empty layout).  Not while locked. */
export async function promptNewTab() {
  if (!ensureUnlocked('add a tab')) return;
  const name = await askText({
    title: 'New tab',
    label: 'Tab name',
    initial: `Tab ${useLayout.getState().layout.tabs.length + 1}`,
    okLabel: 'Add tab',
    validate: (v) => (v.trim() ? null : 'Type a name.'),
  });
  if (name) addTab(name.trim());
}

export function TabBar({ tools, toolsKey = '' }: { tools?: ReactNode; toolsKey?: string } = {}) {
  const tabs = useLayout((s) => s.layout.tabs);
  const activeId = useLayout((s) => s.activeTabId);
  // Locked: no editing controls on the strip (no menu buttons, no + button) and no renaming, reordering, or deleting.
  const locked = useLayout((s) => s.locked);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; tab: DashboardTab } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  // When the tabs do not fit: menu buttons are left out (compact), and the strip fades and shows scroll arrows.
  const [fit, setFit] = useState({ compact: false, canLeft: false, canRight: false });
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const toolsLevel = useFitLevel(toolsRef, DASH_TOOLS_MAX_LEVEL, toolsKey);
  const lefts = useRef(new Map<string, number>());

  const pick = (id: string) => selectTab(id, true, currentOpModeKey());

  // Locking the layout ends a rename in progress (its name is not applied).
  useEffect(() => {
    if (locked) setRenaming(null);
  }, [locked]);

  // Measure whether the tabs fit, on every size change of the strip, the list, or a tab, and on scroll.
  useEffect(() => {
    const list = listRef.current;
    const strip = stripRef.current;
    if (!list || !strip) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      setFit((cur) => {
        const overflow = list.scrollWidth > list.clientWidth + 1;
        let compact = cur.compact;
        if (!compact && overflow) compact = true;
        // Leave compact mode only when the full tabs (with their menu buttons, none while locked) would fit beside the +
        // button and the tools as they are now.
        else if (compact && !overflow && strip.clientWidth - 60 - toolsContentWidth(toolsRef.current) >= list.scrollWidth + tabs.length * (locked ? 0 : MENU_W)) compact = false;
        const canLeft = list.scrollLeft > 1;
        const canRight = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
        return cur.compact === compact && cur.canLeft === canLeft && cur.canRight === canRight ? cur : { compact, canLeft, canRight };
      });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(strip);
    ro.observe(list);
    list.querySelectorAll('[data-tab-id]').forEach((el) => ro.observe(el));
    list.addEventListener('scroll', schedule, { passive: true });
    schedule();
    return () => {
      ro.disconnect();
      list.removeEventListener('scroll', schedule);
      cancelAnimationFrame(raf);
    };
  }, [tabs, fit.compact, locked]);

  const scrollTabs = (dir: number) => {
    const el = listRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: scrollBehavior() });
  };

  // Tabs glide to their new place when the order (or a width) changes.
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    const animate = !prefersReducedMotion();
    listRef.current?.querySelectorAll<HTMLElement>('[data-tab-id]').forEach((el) => {
      const id = el.dataset.tabId!;
      const left = el.offsetLeft;
      next.set(id, left);
      const prev = lefts.current.get(id);
      if (animate && prev != null && prev !== left && typeof el.animate === 'function') {
        el.animate([{ transform: `translateX(${prev - left}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.22, 0.8, 0.36, 1)' });
      }
    });
    lefts.current = next;
  }, [tabs]);

  // Keep the active tab in view when the strip scrolls.
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);

  const remove = async (t: DashboardTab) => {
    if (t.widgets.length) {
      const ok = await askConfirm({
        title: `Delete the tab "${t.name}"?`,
        message: shortcutLabel(`It has ${plural(t.widgets.length, 'widget')}. Ctrl+Z brings it back.`),
        okLabel: 'Delete tab',
        danger: true,
      });
      if (!ok) return;
    }
    deleteTab(t.id);
    if (!t.widgets.length) notify(shortcutLabel(`Tab "${t.name}" deleted. Ctrl+Z brings it back.`), 'info', { timeoutMs: 2500 });
  };

  const exportTab = async (t: DashboardTab) => {
    const json = exportTabJson(t.id);
    if (!json) return;
    try {
      const path = await saveTextFile(`kinetic-tab-${t.name.replace(/[^\w-]+/g, '_')}.json`, json, [{ name: 'Tab JSON', extensions: ['json'] }], 'application/json');
      if (path) notify(`Tab "${t.name}" exported.`, 'ok');
    } catch (e) {
      notifyError('Export failed', e);
    }
  };

  const menuItems = (t: DashboardTab): MenuEntry[] => {
    const idx = tabs.findIndex((x) => x.id === t.id);
    // While locked, the menu keeps what does not rearrange the tabs: the mode and export.
    const edits: MenuEntry[] = locked
      ? []
      : [
          { label: 'Rename', icon: <DashIcon name="rename" />, shortcut: 'F2', onSelect: () => setRenaming(t.id) },
          { label: 'Duplicate', icon: <DashIcon name="duplicate" />, onSelect: () => duplicateTab(t.id) },
          { label: 'Move left', icon: <DashIcon name="moveLeft" />, shortcut: 'Alt+←', disabled: idx <= 0, onSelect: () => moveTab(t.id, idx - 1) },
          { label: 'Move right', icon: <DashIcon name="moveRight" />, shortcut: 'Alt+→', disabled: idx >= tabs.length - 1, onSelect: () => moveTab(t.id, idx + 1) },
        ];
    return [
      { kind: 'title', label: t.name },
      ...edits,
      { kind: 'title', label: 'Open this tab automatically' },
      ...TAB_MODES.map((m) => ({
        label: m.label,
        text: m.label,
        desc: m.hint,
        checked: (t.mode ?? 'none') === m.mode,
        onSelect: () => setTabMode(t.id, m.mode),
      })),
      { kind: 'sep' },
      { label: 'Export tab as JSON…', icon: <DashIcon name="export" />, onSelect: () => void exportTab(t) },
      ...(locked ? [] : [{ label: 'Delete tab…', icon: <DashIcon name="trash" />, shortcut: 'Delete', danger: true, onSelect: () => void remove(t) }]),
    ];
  };

  /** Ends renaming: a new, non-empty name is applied (Enter and leaving the field). */
  const commitRename = (t: DashboardTab, value: string) => {
    const v = value.trim();
    if (v && v !== t.name) renameTab(t.id, v);
    setRenaming(null);
  };

  const focusTab = (i: number) => window.requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus());

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    if (e.target !== e.currentTarget) return;
    let next = -1;
    // Locked: the keys still pick a tab and open its menu; nothing renames, moves, or deletes one.
    if (locked && (e.altKey || e.key === 'F2' || e.key === 'Delete' || (IS_MAC && e.key === 'Backspace'))) return;
    if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      // Alt+arrow moves the tab itself.
      e.preventDefault();
      e.stopPropagation();
      const to = e.key === 'ArrowRight' ? i + 1 : i - 1;
      if (to >= 0 && to < tabs.length) {
        moveTab(tabs[i].id, to);
        focusTab(to);
      }
      return;
    }
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(tabs[i].id);
      return;
    } else if (e.key === 'F2') {
      e.preventDefault();
      setRenaming(tabs[i].id);
      return;
    } else if (e.key === 'Delete' || (IS_MAC && e.key === 'Backspace')) {
      // macOS: the key labeled delete sends Backspace (Delete is fn+delete there).
      e.preventDefault();
      e.stopPropagation();
      void remove(tabs[i]);
      return;
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 4, tab: tabs[i] });
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      pick(tabs[next].id);
      focusTab(next);
    }
  };

  const dragFrom = dragId ? tabs.findIndex((t) => t.id === dragId) : -1;

  return (
    <div className={`dash-strip${fit.compact ? ' compact' : ''}`} ref={stripRef}>
      {(fit.canLeft || fit.canRight) && (
        <button className="dash-tab-scroll" tabIndex={-1} disabled={!fit.canLeft} onClick={() => scrollTabs(-1)} aria-label="Scroll tabs left" title="Scroll tabs left">
          <DashIcon name="moveLeft" size={14} />
        </button>
      )}
      <div
        className="dash-tabs"
        role="tablist"
        aria-label="Dashboard tabs"
        data-left={fit.canLeft ? '' : undefined}
        data-right={fit.canRight ? '' : undefined}
        ref={listRef}
        onWheel={(e) => {
          // A mouse wheel scrolls the strip sideways when there are more tabs than fit.
          const el = e.currentTarget;
          if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
        }}
      >
        {tabs.map((t, i) => {
          const active = t.id === activeId;
          const mode = t.mode ?? 'none';
          const modeInfo = TAB_MODES.find((m) => m.mode === mode);
          const dropClass = dropIdx === i && dragId && dragId !== t.id ? (i > dragFrom ? 'drop-after' : 'drop-before') : '';
          const chip = showModeChip(t.name, mode);
          const menuButton = !locked && !fit.compact && renaming !== t.id;
          return (
            <div
              key={t.id}
              id={dashTabId(t.id)}
              data-tab-id={t.id}
              role="tab"
              aria-selected={active}
              aria-controls={DASH_GRID_PANEL_ID}
              // The name and mode only (the menu button is a mouse shortcut for the menu key and a right-click).
              aria-label={renaming === t.id ? undefined : `${t.name}${mode !== 'none' ? `, opens automatically for ${MODE_SPOKEN[mode]}` : ''}`}
              aria-keyshortcuts={locked ? undefined : 'F2 Delete Alt+ArrowLeft Alt+ArrowRight'}
              tabIndex={active ? 0 : -1}
              className={`dash-tab ${active ? 'active' : ''} ${dragId === t.id ? 'dragging' : ''} ${dropClass}`}
              // With no menu button at its end, the tab's padding is even on both sides (12 px after a chip, as compact
              // tabs have).
              style={!menuButton ? { paddingRight: chip ? 12 : 14 } : undefined}
              onClick={() => pick(t.id)}
              onDoubleClick={() => !locked && setRenaming(t.id)}
              onKeyDown={(e) => renaming !== t.id && onKeyDown(e, i)}
              onAuxClick={(e) => {
                // Middle click closes, like browser tabs (not while the layout is locked).
                if (e.button === 1 && !locked) {
                  e.preventDefault();
                  void remove(t);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, tab: t });
              }}
              draggable={!locked && renaming !== t.id}
              onDragStart={(e) => {
                setDragId(t.id);
                e.dataTransfer.setData('text/plain', t.name);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropIdx !== i) setDropIdx(i);
              }}
              onDrop={(e) => {
                if (!dragId) return;
                e.preventDefault();
                // Dragging right lands after the hovered tab, dragging left lands before it.
                if (dragId !== t.id) moveTab(dragId, i);
                setDragId(null);
                setDropIdx(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropIdx(null);
              }}
              title={
                renaming === t.id
                  ? undefined
                  : `${t.name}${mode !== 'none' && modeInfo ? `\n${modeInfo.hint}` : ''}\n${locked ? 'Right-click for options' : 'Double-click to rename, drag to reorder, right-click for options'}${i < 9 ? `. Key ${i + 1} opens it.` : '.'}`
              }
            >
              {renaming === t.id ? (
                <input
                  className="dash-tab-input"
                  defaultValue={t.name}
                  autoFocus
                  aria-label="Tab name"
                  size={Math.max(6, Math.min(24, t.name.length + 1))}
                  onFocus={(e) => e.target.select()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      commitRename(t, (e.target as HTMLInputElement).value);
                      focusTab(i);
                    } else if (e.key === 'Escape') {
                      setRenaming(null);
                      focusTab(i);
                    }
                  }}
                  onBlur={(e) => commitRename(t, e.target.value)}
                />
              ) : (
                // data-text reserves the width of the bold (active) label, so tabs do not shift when the selection changes.
                <span className="dash-tab-name" data-text={t.name}>
                  <span className="truncate">{t.name}</span>
                </span>
              )}
              {chip && (
                <span className="dash-tab-mode" aria-hidden>
                  {MODE_TAG[mode]}
                </span>
              )}
              {menuButton && (
                // The tab's menu (Delete tab is in it, with its confirmation): a small round button (dashboard.css
                // .dash-tab-menu: shown on hover, focus, and the active tab).
                <button
                  className="dash-tab-menu"
                  tabIndex={-1}
                  aria-hidden
                  aria-label={`Options for the tab ${t.name}`}
                  title="Tab options"
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ x: r.left, y: r.bottom + 4, tab: t });
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  <DashIcon name="caret" size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {(fit.canLeft || fit.canRight) && (
        <button className="dash-tab-scroll" tabIndex={-1} disabled={!fit.canRight} onClick={() => scrollTabs(1)} aria-label="Scroll tabs right" title="Scroll tabs right">
          <DashIcon name="moveRight" size={14} />
        </button>
      )}
      {!locked && (
        <button className="dash-tab-add" onClick={() => void promptNewTab()} aria-label="Add a tab" title="Add a tab">
          <DashIcon name="plus" size={16} />
        </button>
      )}
      {tools != null && (
        <div className="dash-strip-tools" role="group" aria-label="Dashboard tools" data-level={toolsLevel} ref={toolsRef}>
          <DashToolsLevel.Provider value={toolsLevel}>{tools}</DashToolsLevel.Provider>
        </div>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menuItems(menu.tab)} onClose={() => setMenu(null)} label={`Tab ${menu.tab.name}`} minWidth={270} returnFocus={() => document.querySelector<HTMLElement>('.dash-tab.active') ?? document.querySelector<HTMLElement>('.dash-tab')} />}
    </div>
  );
}
