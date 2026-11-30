// Dashboard tab strip: select (click or arrow keys), rename (double-click), reorder (drag), context menu with
// mode (automatic tab switching), duplicate, export, and delete.
import { useRef, useState } from 'react';
import type { DashboardTab, TabMode } from './types';
import {
  TAB_MODES,
  addTab,
  deleteTab,
  duplicateTab,
  exportTabJson,
  moveTab,
  renameTab,
  selectTab,
  setTabMode,
  useLayout,
} from './layoutStore';
import { currentOpModeKey } from './robotEvents';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { saveTextFile } from '../components/files';

const MODE_TAG: Record<TabMode, string> = { none: '', auto: 'AUTO', teleop: 'TELEOP', testing: 'TEST', disabled: 'OFF' };

export function TabBar() {
  const tabs = useLayout((s) => s.layout.tabs);
  const activeId = useLayout((s) => s.activeTabId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; tab: DashboardTab } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const pick = (id: string) => selectTab(id, true, currentOpModeKey());

  const newTab = async () => {
    const name = await askText({
      title: 'New tab',
      label: 'Tab name',
      initial: `Tab ${tabs.length + 1}`,
      okLabel: 'Add tab',
      validate: (v) => (v.trim() ? null : 'Type a name.'),
    });
    if (name) addTab(name.trim());
  };

  const remove = async (t: DashboardTab) => {
    const ok = await askConfirm({
      title: `Delete the tab "${t.name}"?`,
      message: `It has ${t.widgets.length} widget${t.widgets.length === 1 ? '' : 's'}. Ctrl+Z brings it back.`,
      okLabel: 'Delete tab',
      danger: true,
    });
    if (ok) deleteTab(t.id);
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
    return [
      { kind: 'title', label: t.name },
      { label: 'Rename…', shortcut: 'Double-click', onSelect: () => setRenaming(t.id) },
      { kind: 'title', label: 'Select automatically when' },
      ...TAB_MODES.map((m) => ({
        label: m.label,
        text: m.label,
        desc: m.hint,
        checked: (t.mode ?? 'none') === m.mode,
        onSelect: () => setTabMode(t.id, m.mode),
      })),
      { kind: 'sep' },
      { label: 'Move left', disabled: idx <= 0, onSelect: () => moveTab(t.id, idx - 1) },
      { label: 'Move right', disabled: idx >= tabs.length - 1, onSelect: () => moveTab(t.id, idx + 1) },
      { label: 'Duplicate', onSelect: () => duplicateTab(t.id) },
      { label: 'Export tab as JSON…', onSelect: () => void exportTab(t) },
      { kind: 'sep' },
      { label: 'Delete tab…', danger: true, onSelect: () => void remove(t) },
    ];
  };

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else if (e.key === 'F2') {
      e.preventDefault();
      setRenaming(tabs[i].id);
      return;
    } else if (e.key === 'Delete') {
      e.preventDefault();
      void remove(tabs[i]);
      return;
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 2, tab: tabs[i] });
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      pick(tabs[next].id);
      listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    }
  };

  return (
    <div className="dash-tabs" role="tablist" aria-label="Dashboard tabs" ref={listRef}>
      {tabs.map((t, i) => {
        const active = t.id === activeId;
        const mode = t.mode ?? 'none';
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={`dash-tab ${active ? 'active' : ''} ${dragId === t.id ? 'dragging' : ''} ${dropIdx === i && dragId !== t.id ? 'drop-before' : ''}`}
            onClick={() => pick(t.id)}
            onDoubleClick={() => setRenaming(t.id)}
            onKeyDown={(e) => renaming !== t.id && onKeyDown(e, i)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, tab: t });
            }}
            draggable={renaming !== t.id}
            onDragStart={(e) => {
              setDragId(t.id);
              e.dataTransfer.setData('text/plain', t.name);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              setDropIdx(i);
            }}
            onDrop={(e) => {
              if (!dragId) return;
              e.preventDefault();
              // Dragging right lands after the hovered tab, dragging left lands before it.
              moveTab(dragId, i);
              setDragId(null);
              setDropIdx(null);
            }}
            onDragEnd={() => {
              setDragId(null);
              setDropIdx(null);
            }}
            title={`${t.name}${mode !== 'none' ? ` · selected automatically for ${TAB_MODES.find((m) => m.mode === mode)?.label}` : ''}\nDouble-click to rename, right-click for options${i < 9 ? `, key ${i + 1}` : ''}`}
          >
            {renaming === t.id ? (
              <input
                className="input dash-tab-input"
                defaultValue={t.name}
                autoFocus
                aria-label="Tab name"
                onFocus={(e) => e.target.select()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    const v = (e.target as HTMLInputElement).value.trim();
                    if (v) renameTab(t.id, v);
                    setRenaming(null);
                  } else if (e.key === 'Escape') setRenaming(null);
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== t.name) renameTab(t.id, v);
                  setRenaming(null);
                }}
              />
            ) : (
              <span className="truncate dash-tab-name">{t.name}</span>
            )}
            {mode !== 'none' && <span className={`dash-tab-mode mode-${mode}`}>{MODE_TAG[mode]}</span>}
          </div>
        );
      })}
      <button className="btn ghost icon small dash-tab-add" onClick={() => void newTab()} aria-label="Add a tab" title="Add a tab">
        +
      </button>
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menuItems(menu.tab)} onClose={() => setMenu(null)} label={`Tab ${menu.tab.name}`} minWidth={250} />}
    </div>
  );
}
