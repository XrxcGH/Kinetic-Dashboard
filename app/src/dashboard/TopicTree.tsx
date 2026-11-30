// Topic tree sidebar: every robot topic in folders (split at "/"), with live values and types.
// Drag a topic onto the grid to make a widget; Enter adds it to the current tab; right-click a folder to
// auto-populate a new tab with one widget per topic.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { formatValue } from '../components/format';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { notify } from '../components/toast';
import { setDragPayload, TOPIC_MIME } from './dragState';
import { activeTab, addTab, addWidgetAuto, useLayout } from './layoutStore';
import { autoPopulateWidgets, fittingWidgets, makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';

interface Folder {
  path: string; // "Shooter" or "Shooter/PID"
  name: string;
  folders: Map<string, Folder>;
  topics: string[]; // full names
}

function buildTree(names: string[]): Folder {
  const root: Folder = { path: '', name: '', folders: new Map(), topics: [] };
  for (const name of names) {
    const parts = name.split('/').filter(Boolean);
    let f = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const path = parts.slice(0, i + 1).join('/');
      let next = f.folders.get(parts[i]);
      if (!next) {
        next = { path, name: parts[i], folders: new Map(), topics: [] };
        f.folders.set(parts[i], next);
      }
      f = next;
    }
    f.topics.push(name);
  }
  return root;
}

function allTopicsIn(f: Folder): string[] {
  const out = f.topics.slice();
  for (const sub of f.folders.values()) out.push(...allTopicsIn(sub));
  return out;
}

type Row = { kind: 'folder'; folder: Folder; depth: number } | { kind: 'topic'; name: string; depth: number };

const OPEN_KEY = 'kinetic.topicTreeOpen';

function useTick(ms: number) {
  const [, setT] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setT((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function TopicTree({ onClose }: { onClose(): void }) {
  const topics = useRobot((s) => s.topics);
  const status = useRobot((s) => s.status);
  // Only the NUMBER of value keys (values change at 50 Hz; the tree refreshes its values on a 250 ms tick).
  const valueCount = useRobot((s) => Object.keys(s.values).length);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'));
    } catch {
      return new Set();
    }
  });
  const [focusIdx, setFocusIdx] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeTabWidgets = useLayout((s) => s.layout.tabs.find((t) => t.id === s.activeTabId)?.widgets);
  useTick(250);

  // Names: announced topics plus values without an announcement.
  const valueKeys = useMemo(() => Object.keys(useRobot.getState().values), [valueCount]);
  const names = useMemo(() => {
    const set = new Set(Object.keys(topics));
    for (const k of valueKeys) set.add(k);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [topics, valueKeys]);

  const shown = useMemo(() => new Set((activeTabWidgets ?? []).flatMap((w) => [w, ...(w.children ?? [])]).flatMap(widgetTopics)), [activeTabWidgets]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => (q ? names.filter((n) => n.toLowerCase().includes(q)) : names), [names, q]);
  const tree = useMemo(() => buildTree(filtered), [filtered]);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    const walk = (f: Folder, depth: number) => {
      const folders = Array.from(f.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
      for (const sub of folders) {
        out.push({ kind: 'folder', folder: sub, depth });
        if (q || open.has(sub.path)) walk(sub, depth + 1);
      }
      for (const t of f.topics) out.push({ kind: 'topic', name: t, depth });
    };
    walk(tree, 0);
    return out;
  }, [tree, open, q]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(Array.from(open)));
    } catch {
      /* ignore */
    }
  }, [open]);

  useEffect(() => {
    if (focusIdx >= rows.length) setFocusIdx(Math.max(0, rows.length - 1));
  }, [rows.length, focusIdx]);

  const toggle = (path: string, to?: boolean) =>
    setOpen((s) => {
      const n = new Set(s);
      const want = to ?? !n.has(path);
      if (want) n.add(path);
      else n.delete(path);
      return n;
    });

  const addToTab = (name: string, defType?: string) => {
    const tab = activeTab();
    if (!tab) return;
    const info = topicInfoFor(name);
    const cands = fittingWidgets(info);
    const def = defType ? cands.find((c) => c.def.type === defType)?.def : cands[0]?.def;
    if (!def) {
      notify(`No widget can show ${name}.`, 'warn');
      return;
    }
    const inst = makeInstance(def, info);
    addWidgetAuto(tab.id, inst);
    notify(`Added ${def.name} for ${name}.`, 'ok', { timeoutMs: 1800 });
  };

  const populate = (f: Folder) => {
    const list = allTopicsIn(f);
    const widgets = autoPopulateWidgets(list);
    if (!widgets.length) {
      notify(`No widget fits the topics in ${f.path}.`, 'warn');
      return;
    }
    addTab(f.name, widgets);
    notify(`New tab "${f.name}" with ${widgets.length} widget${widgets.length === 1 ? '' : 's'}.`, 'ok');
  };

  const addAllHere = (f: Folder) => {
    const tab = activeTab();
    if (!tab) return;
    for (const n of allTopicsIn(f)) {
      const info = topicInfoFor(n);
      const def = fittingWidgets(info)[0]?.def;
      if (def) addWidgetAuto(tab.id, makeInstance(def, info));
    }
  };

  const openMenu = (row: Row, x: number, y: number) => {
    if (row.kind === 'folder') {
      const n = allTopicsIn(row.folder).length;
      setMenu({
        x,
        y,
        items: [
          { kind: 'title', label: row.folder.path },
          { label: 'Auto-populate a new tab', desc: `One widget per topic (${n})`, onSelect: () => populate(row.folder) },
          { label: 'Add all to this tab', desc: `${n} widget${n === 1 ? '' : 's'} in free spots`, onSelect: () => addAllHere(row.folder) },
          { kind: 'sep' },
          { label: open.has(row.folder.path) ? 'Collapse' : 'Expand', onSelect: () => toggle(row.folder.path) },
        ],
      });
    } else {
      const cands = fittingWidgets(topicInfoFor(row.name));
      setMenu({
        x,
        y,
        items: [
          { kind: 'title', label: `Add ${row.name} as…` },
          ...cands.map((c, i) => ({ label: c.def.name, icon: i === 0 ? '★' : '', desc: i === 0 ? 'Best fit' : undefined, onSelect: () => addToTab(row.name, c.def.type) })),
          ...(cands.length ? [] : [{ label: 'No widget fits this topic', disabled: true, onSelect: () => {} }]),
          { kind: 'sep' as const },
          {
            label: 'Copy topic name',
            onSelect: () => {
              void navigator.clipboard?.writeText(row.name).catch(() => {});
            },
          },
        ],
      });
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const row = rows[focusIdx];
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusIdx((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'ArrowRight' && row?.kind === 'folder') {
      e.preventDefault();
      if (!open.has(row.folder.path)) toggle(row.folder.path, true);
      else setFocusIdx((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === 'ArrowLeft' && row) {
      e.preventDefault();
      if (row.kind === 'folder' && open.has(row.folder.path)) toggle(row.folder.path, false);
      else {
        // Jump to the parent folder.
        for (let i = focusIdx - 1; i >= 0; i--) {
          const r = rows[i];
          if (r.kind === 'folder' && r.depth < row.depth) {
            setFocusIdx(i);
            break;
          }
        }
      }
    } else if ((e.key === 'Enter' || e.key === ' ') && row) {
      e.preventDefault();
      if (row.kind === 'folder') toggle(row.folder.path);
      else addToTab(row.name);
    } else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && row) {
      e.preventDefault();
      const el = listRef.current?.querySelector<HTMLElement>(`[data-row="${focusIdx}"]`);
      const r = el?.getBoundingClientRect();
      openMenu(row, r ? r.left + 20 : 100, r ? r.bottom : 100);
    }
  };

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${focusIdx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusIdx]);

  const values = useRobot.getState().values;

  return (
    <aside className="topic-tree slide-in-right" aria-label="Topics">
      <div className="tt-head">
        <span className="tt-title">Topics</span>
        <span className="badge off" title="Number of topics">
          {names.length}
        </span>
        <span className="spacer" />
        <button className="btn ghost icon small" onClick={onClose} aria-label="Hide the topic panel" title="Hide the topic panel (T)">
          ⟨
        </button>
      </div>
      <input
        className="input tt-search"
        placeholder="Search topics"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search topics"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            listRef.current?.focus();
          } else if (e.key === 'Escape') setQuery('');
        }}
      />
      <div className="tt-hint hint">Drag onto the grid, or press Enter to add. Right-click a folder for auto layout.</div>
      <div
        className="tt-list"
        ref={listRef}
        role="tree"
        aria-label="Robot topics"
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-activedescendant={rows[focusIdx] ? `tt-row-${focusIdx}` : undefined}
      >
        {!rows.length && (
          <div className="tt-empty">
            {names.length ? 'No topic matches the search.' : status === 'connected' ? 'The robot has not published any topics yet.' : 'Connect to the robot to see its topics.'}
          </div>
        )}
        {rows.map((row, i) =>
          row.kind === 'folder' ? (
            <div
              key={`f:${row.folder.path}`}
              id={`tt-row-${i}`}
              data-row={i}
              role="treeitem"
              aria-expanded={!!q || open.has(row.folder.path)}
              aria-level={row.depth + 1}
              className={`tt-row tt-folder ${focusIdx === i ? 'focus' : ''}`}
              style={{ paddingLeft: 6 + row.depth * 14 }}
              onClick={() => {
                setFocusIdx(i);
                toggle(row.folder.path);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setFocusIdx(i);
                openMenu(row, e.clientX, e.clientY);
              }}
              title={`${row.folder.path} (right-click for auto layout)`}
            >
              <span className="tt-caret" aria-hidden>
                {q || open.has(row.folder.path) ? '▾' : '▸'}
              </span>
              <span className="tt-name truncate">{row.folder.name}</span>
              <span className="tt-count">{allTopicsIn(row.folder).length}</span>
            </div>
          ) : (
            <TopicRow
              key={`t:${row.name}`}
              idx={i}
              name={row.name}
              depth={row.depth}
              info={topics[row.name]}
              value={values[row.name]}
              focused={focusIdx === i}
              used={shown.has(row.name)}
              onFocus={() => setFocusIdx(i)}
              onAdd={() => addToTab(row.name)}
              onMenu={(x, y) => openMenu(row, x, y)}
            />
          ),
        )}
      </div>
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} label="Topic actions" minWidth={230} />}
    </aside>
  );
}

const TopicRow = memo(function TopicRow({
  idx,
  name,
  depth,
  info,
  value,
  focused,
  used,
  onFocus,
  onAdd,
  onMenu,
}: {
  idx: number;
  name: string;
  depth: number;
  info: TopicInfo | undefined;
  value: unknown;
  focused: boolean;
  used: boolean;
  onFocus(): void;
  onAdd(): void;
  onMenu(x: number, y: number): void;
}) {
  const leaf = name.slice(name.lastIndexOf('/') + 1);
  const type = info?.type ?? (value === undefined ? '?' : Array.isArray(value) ? 'array' : typeof value === 'number' ? 'double' : typeof value);
  const text = value === undefined ? '—' : formatValue(value);
  const isBool = typeof value === 'boolean';
  return (
    <div
      id={`tt-row-${idx}`}
      data-row={idx}
      role="treeitem"
      aria-level={depth + 1}
      aria-label={`${name}, ${type}, value ${text}`}
      className={`tt-row tt-topic ${focused ? 'focus' : ''} ${used ? 'used' : ''}`}
      style={{ paddingLeft: 20 + depth * 14 }}
      draggable
      onDragStart={(e) => {
        setDragPayload({ kind: 'topic', name });
        e.dataTransfer.setData(TOPIC_MIME, name);
        e.dataTransfer.setData('text/plain', name);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDragEnd={() => setDragPayload(null)}
      onClick={onFocus}
      onDoubleClick={onAdd}
      onContextMenu={(e) => {
        e.preventDefault();
        onFocus();
        onMenu(e.clientX, e.clientY);
      }}
      title={`${name}\n${type}${info?.kind ? ` · ${info.kind}` : ''}${info?.writable ? ' · writable' : ''}${info?.meta?.description ? `\n${info.meta.description}` : ''}\nDrag onto the grid, or double-click to add.`}
    >
      <span className="tt-name truncate">
        {leaf}
        {info?.writable && (
          <span className="tt-writable" aria-label="writable" title="Writable from the dashboard">
            ✎
          </span>
        )}
      </span>
      <span className={`tt-value mono truncate ${isBool ? (value ? 'text-go' : 'text-stop') : ''}`}>
        {isBool ? (value ? '✓ true' : '✕ false') : text}
      </span>
      <span className="tt-type">{type}</span>
    </div>
  );
});
