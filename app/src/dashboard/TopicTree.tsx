// Topics tab of the side panel: every robot topic in folders (split at "/"), with live values and types.
// Drag a topic onto the grid to make a widget; Enter or a double-click adds it to the current tab; right-click a
// folder to fill a new tab with one widget per topic.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import { isConnecting, useRobot } from '../robot/store';
import { reachChecks, useUnreachable } from '../robot/reach';
import { formatValue, leafName } from '../lib/format';
import { readJSON, TOPIC_TREE_OPEN_KEY, writeJSON } from '../lib/storage';
import { createFocusRequest, useInterval } from '../lib/hooks';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { notify } from '../components/toast';
import { shortcutLabel } from '../lib/platform';
import { plural } from '../lib/text';
import { setDragPayload, TOPIC_MIME } from './dragState';
import { activeTab, addTab, addWidgetAuto, addWidgetsAuto, ensureUnlocked, useLayout } from './layoutStore';
import { autoPopulateWidgets, bestWidget, fittingWidgets, makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';
import type { WidgetInstance } from './types';
import { Icon } from '../components/icons';
import { DashIcon } from './icons';
import { PanelSearch } from './PanelSearch';
import { parseRoutePlan } from '../field/routePlan';

interface Folder {
  path: string; // "Shooter" or "Shooter/PID"
  name: string;
  folders: Map<string, Folder>;
  topics: string[]; // full names
  /** Topics in this folder and all of its subfolders. */
  count: number;
}

function buildTree(names: string[]): Folder {
  const root: Folder = { path: '', name: '', folders: new Map(), topics: [], count: 0 };
  for (const name of names) {
    const parts = name.split('/').filter(Boolean);
    let f = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const path = parts.slice(0, i + 1).join('/');
      let next = f.folders.get(parts[i]);
      if (!next) {
        next = { path, name: parts[i], folders: new Map(), topics: [], count: 0 };
        f.folders.set(parts[i], next);
      }
      f = next;
    }
    f.topics.push(name);
  }
  const countIn = (f: Folder): number => {
    let n = f.topics.length;
    for (const sub of f.folders.values()) n += countIn(sub);
    f.count = n;
    return n;
  };
  countIn(root);
  return root;
}

function allTopicsIn(f: Folder): string[] {
  const out = f.topics.slice();
  for (const sub of f.folders.values()) out.push(...allTopicsIn(sub));
  return out;
}

type Row = { kind: 'folder'; folder: Folder; depth: number } | { kind: 'topic'; name: string; depth: number };

const useSearchFocus = createFocusRequest();

/** `focusKey` changes when the panel wants the search box focused (the T shortcut). */
export function TopicTree({ focusKey = 0 }: { focusKey?: number }) {
  const topics = useRobot((s) => s.topics);
  const status = useRobot((s) => s.status);
  const unreachable = useUnreachable();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(readJSON<string[]>(TOPIC_TREE_OPEN_KEY, []));
    } catch {
      return new Set();
    }
  });
  const [focusIdx, setFocusIdx] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeTabWidgets = useLayout((s) => s.layout.tabs.find((t) => t.id === s.activeTabId)?.widgets);
  // Re-renders the tree every 250 ms (live values, and value names that arrive without an announcement).
  const [, setTick] = useState(0);
  useInterval(() => setTick((t) => t + 1), 250);

  useSearchFocus(focusKey, () => searchRef.current?.focus());

  // Names: announced topics plus values without an announcement.  Values change at 50 Hz, so the list of value names
  // is checked on the tree's own 250 ms tick (not on every store update) and only replaced when a name was added.
  const values = useRobot.getState().values;
  const valueKeysRef = useRef<string[]>([]);
  const keysNow = Object.keys(values);
  if (keysNow.length !== valueKeysRef.current.length) valueKeysRef.current = keysNow;
  const valueKeys = valueKeysRef.current;
  const names = useMemo(() => {
    const set = new Set(Object.keys(topics));
    for (const k of valueKeys) set.add(k);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [topics, valueKeys]);

  // What the cards show, with their automatic (role-bound) topics resolved, so a found topic is highlighted too.
  const shown = useMemo(
    () => new Set((activeTabWidgets ?? []).flatMap((w) => [w, ...(w.children ?? [])]).flatMap((w) => widgetTopics(w, topics))),
    [activeTabWidgets, topics],
  );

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
    writeJSON(TOPIC_TREE_OPEN_KEY, Array.from(open));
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
    if (!tab || !ensureUnlocked('add widgets')) return;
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
    notify(`New tab "${f.name}" with ${plural(widgets.length, 'widget')}.`, 'ok');
  };

  const addAllHere = (f: Folder) => {
    const tab = activeTab();
    if (!tab || !ensureUnlocked('add widgets')) return;
    const list: WidgetInstance[] = [];
    for (const name of allTopicsIn(f)) {
      const info = topicInfoFor(name);
      const def = bestWidget(info);
      if (def) list.push(makeInstance(def, info));
    }
    // One step: a single Ctrl+Z removes them all.
    const n = addWidgetsAuto(tab.id, list).length;
    notify(n ? shortcutLabel(`Added ${plural(n, 'widget')} from ${f.path}. Ctrl+Z removes them.`) : `No widget fits the topics in ${f.path}.`, n ? 'ok' : 'warn', {
      timeoutMs: 2200,
    });
  };

  const openMenu = (row: Row, x: number, y: number) => {
    if (row.kind === 'folder') {
      const n = row.folder.count;
      setMenu({
        x,
        y,
        items: [
          { kind: 'title', label: row.folder.path },
          { label: 'Fill a new tab', icon: <DashIcon name="layout" />, desc: `One widget per topic (${n})`, onSelect: () => populate(row.folder) },
          { label: 'Add all to this tab', icon: <DashIcon name="plus" />, desc: `${plural(n, 'widget')} in free spots`, onSelect: () => addAllHere(row.folder) },
          { kind: 'sep' },
          { label: open.has(row.folder.path) ? 'Collapse' : 'Expand', icon: <DashIcon name={open.has(row.folder.path) ? 'chevron' : 'caret'} />, onSelect: () => toggle(row.folder.path) },
        ],
      });
    } else {
      const cands = fittingWidgets(topicInfoFor(row.name));
      setMenu({
        x,
        y,
        items: [
          { kind: 'title', label: `Add ${row.name} as` },
          ...cands.map((c, i) => ({
            label: c.def.name,
            icon: i === 0 ? <DashIcon name="star" /> : c.def.icon && <Icon name={c.def.icon} />,
            desc: i === 0 ? 'Best fit' : undefined,
            onSelect: () => addToTab(row.name, c.def.type),
          })),
          ...(cands.length ? [] : [{ label: 'No widget fits this topic', disabled: true, onSelect: () => {} }]),
          { kind: 'sep' as const },
          {
            label: 'Copy topic name',
            icon: <DashIcon name="copy" />,
            onSelect: () => {
              void navigator.clipboard?.writeText(row.name).catch(() => {});
              notify('Topic name copied.', 'info', { timeoutMs: 1500 });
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
      if (focusIdx === 0) searchRef.current?.focus();
      else setFocusIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocusIdx(Math.max(0, rows.length - 1));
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

  // Stable row callbacks (the rows are memoized and re-render only when their own value or state changes); they
  // reach the latest handlers through a ref.
  const handlers = useRef({ addToTab, openMenu });
  handlers.current = { addToTab, openMenu };
  const onRowAdd = useCallback((name: string) => handlers.current.addToTab(name), []);
  const onRowMenu = useCallback((name: string, x: number, y: number) => handlers.current.openMenu({ kind: 'topic', name, depth: 0 }, x, y), []);

  return (
    <div className="tt">
      <PanelSearch inputRef={searchRef} label="Search topics" value={query} onChange={setQuery} onArrowDown={() => listRef.current?.focus()} />
      <div className="sd-hint hint">
        {names.length ? (
          <>
            <strong>{q ? `${filtered.length} of ${names.length}` : names.length}</strong> topic{names.length === 1 ? '' : 's'}. Drag one onto the grid, or press Enter to add it.
          </>
        ) : (
          'Robot values appear here once the robot is connected.'
        )}
      </div>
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
          <div className="sd-empty">
            <div className="sd-empty-icon" aria-hidden>
              <DashIcon name={names.length ? 'search' : 'topics'} size={22} />
            </div>
            <div className="sd-empty-title">
              {names.length ? 'No topic matches' : status === 'connected' ? 'No topics yet' : isConnecting(status) ? (unreachable ? "Can't reach the robot" : 'Connecting to the robot') : 'Not connected'}
            </div>
            <div className="sd-empty-hint">
              {names.length
                ? 'Try a shorter search, or part of a folder name.'
                : status === 'connected'
                  ? 'The robot has not published any topics. Start an OpMode that uses Kinetic.'
                  : isConnecting(status) && unreachable
                    ? reachChecks(useRobot.getState().host, useRobot.getState().link)
                  : isConnecting(status)
                    ? 'Its topics show here as soon as the robot answers.'
                    : 'Connect to the robot (or replay a recording) to see its topics here.'}
            </div>
            {names.length > 0 && (
              <button className="btn small" onClick={() => setQuery('')}>
                Clear the search
              </button>
            )}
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
              className={`tt-row tt-folder ${focusIdx === i ? 'focus' : ''} ${q || open.has(row.folder.path) ? 'open' : ''}`}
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
              title={`${row.folder.path}\nRight-click to fill a tab with these topics.`}
            >
              <span className="tt-caret" aria-hidden>
                <DashIcon name="chevron" size={14} />
              </span>
              <span className="tt-name truncate">{row.folder.name}</span>
              <span className="tt-count">{row.folder.count}</span>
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
              onFocus={setFocusIdx}
              onAdd={onRowAdd}
              onMenu={onRowMenu}
            />
          ),
        )}
      </div>
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} label="Topic actions" minWidth={240} />}
    </div>
  );
}

/** A route plan's short value text ("7 steps · Shoot and park") instead of its JSON (parse is cached). */
function routeValueText(value: unknown): string {
  const plan = parseRoutePlan(value);
  if (!plan) return 'No plan';
  const n = plan.steps.length;
  const title = plan.name ?? plan.id;
  return `${plural(n, 'step')}${title ? ` · ${title}` : ''}`;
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
  onFocus(idx: number): void;
  onAdd(name: string): void;
  onMenu(name: string, x: number, y: number): void;
}) {
  const leaf = leafName(name);
  const type = info?.type ?? (value === undefined ? '?' : Array.isArray(value) ? 'array' : typeof value === 'number' ? 'double' : typeof value);
  const isRoute = info?.kind === 'route';
  const text = value === undefined ? '—' : isRoute ? routeValueText(value) : formatValue(value);
  const isBool = typeof value === 'boolean';
  return (
    <div
      id={`tt-row-${idx}`}
      data-row={idx}
      role="treeitem"
      aria-level={depth + 1}
      aria-label={`${name}, ${isRoute ? 'planned route' : type}, value ${text}${used ? ', on this tab' : ''}`}
      className={`tt-row tt-topic ${focused ? 'focus' : ''} ${used ? 'used' : ''}`}
      style={{ paddingLeft: 6 + depth * 14 }}
      draggable
      onDragStart={(e) => {
        setDragPayload({ kind: 'topic', name });
        e.dataTransfer.setData(TOPIC_MIME, name);
        e.dataTransfer.setData('text/plain', name);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDragEnd={() => setDragPayload(null)}
      onClick={() => onFocus(idx)}
      onDoubleClick={() => onAdd(name)}
      onContextMenu={(e) => {
        e.preventDefault();
        onFocus(idx);
        onMenu(name, e.clientX, e.clientY);
      }}
      title={`${name}\n${type}${info?.kind ? ` · ${info.kind}` : ''}${info?.writable ? ' · writable' : ''}${used ? ' · on this tab' : ''}${info?.meta?.description ? `\n${info.meta.description}` : ''}${isRoute ? '\nA planned autonomous route: drop it on the grid for a Field widget that draws it.' : ''}\nDrag onto the grid, or double-click to add.`}
    >
      <span className="tt-grip" aria-hidden>
        <DashIcon name="grip" size={14} />
      </span>
      <span className="tt-name truncate">
        {isRoute && (
          <span className="tt-route-icon" aria-hidden title="Planned route">
            <DashIcon name="route" size={13} />
          </span>
        )}
        {leaf}
        {info?.writable && (
          <span className="tt-writable" aria-label="Writable" title="Writable from the dashboard">
            <DashIcon name="pencil" size={11} />
          </span>
        )}
      </span>
      <span className={`tt-value mono truncate ${isBool ? (value ? 'text-go' : 'text-stop') : ''}`}>{isBool ? (value ? '✓ true' : '✕ false') : text}</span>
      <span className="tt-type">{type}</span>
    </div>
  );
});
