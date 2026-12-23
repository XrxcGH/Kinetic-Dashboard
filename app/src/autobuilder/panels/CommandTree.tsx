// Command tree editor: the auto's root sequential group (and event-marker command trees) with an add menu (path,
// pathfind to a linked waypoint, named command, wait, sequential / parallel / race / deadline groups), drag to reorder
// and nest, keyboard reorder (Alt+arrows), inline editors (path picker, waypoint picker and goal rotation, named-command
// combobox with an Unknown flag, wait seconds), per-step times from the timeline, and validation messages next to each
// step.
//
// Keyboard (tree pattern, flat treeitems with aria-level): Up/Down move between steps, Left/Right collapse/expand a
// group (or go to its parent), Home/End, Enter edits the step, Delete removes it, Alt+Up/Down moves it, Alt+Right puts it
// into the group above, Alt+Left takes it out of its group, Shift+F10 opens the step menu.
import { shortcutLabel } from '../../lib/platform';
import { plural } from '../../lib/text';
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { KAuto, KCommandNode } from '@shared/protocol';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { useAutoTimeline } from '../derived';
import { validateCommandTree, type CommandIssue } from '../math/timeline';
import { isGroupNode, nodeAtPath, type NodePath } from '../commandTree';
import { insertCommand, moveCommand, removeCommand, replaceCommand } from '../pathEdit';
import { fileKey, useAutoBuilder } from '../store';
import { NameCombo, NumberField, newGesture } from './controls';
import { useAutoEditor, useCommandSources, useCommandSuggestions, useRegisteredCommands } from './hooks';
import {
  GROUP_HINT, GROUP_LABEL, formatSeconds, insertionPoint, keyboardMove, nodeLabel, nodeSpans, pathAfterMove, samePath, type MoveKey,
} from './logic';
import './panels.css';

type GroupType = 'sequential' | 'parallel' | 'race' | 'deadline';
const GROUP_TYPES: GroupType[] = ['sequential', 'parallel', 'race', 'deadline'];
const GLYPH: Record<KCommandNode['type'], string> = { path: '➝', pathfind: '◎', named: '◆', wait: '◷', sequential: '⇣', parallel: '⇉', race: '⚑', deadline: '⏱' };
const KIND: Record<KCommandNode['type'], string> = {
  path: 'Path',
  pathfind: 'Pathfind',
  named: 'Command',
  wait: 'Wait',
  sequential: 'Sequential',
  parallel: 'Parallel',
  race: 'Race',
  deadline: 'Deadline',
};
const keyOf = (p: NodePath) => p.join('/');
const clone = (n: KCommandNode): KCommandNode => JSON.parse(JSON.stringify(n)) as KCommandNode;

export interface CommandTreeEditorProps {
  root: KCommandNode;
  onChange(next: KCommandNode, gesture: string, select?: NodePath | null): void;
  onDone(): void;
  selected: NodePath | null;
  onSelect(node: NodePath | null): void;
  /** Event markers cannot drive paths. */
  allowPaths: boolean;
  pathNames: string[];
  /** The project's linked waypoint names (Pathfind to steps). */
  waypointNames?: string[];
  issues: CommandIssue[];
  /** Node time spans from the auto timeline (key = path joined with "/"). */
  spans?: Map<string, { t0: number; t1: number }>;
  label: string;
  emptyText: string;
}

interface Row {
  path: NodePath;
  node: KCommandNode;
  depth: number;
  setSize: number;
  posInSet: number;
  /** First child of a deadline group. */
  isDeadline: boolean;
}

interface DropTarget {
  key: string;
  zone: 'before' | 'after' | 'inside' | 'end';
  toParent: NodePath;
  toIndex: number;
}

export function CommandTreeEditor(p: CommandTreeEditorProps) {
  const { root } = p;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string; from: HTMLElement | null } | null>(null);
  const [drag, setDrag] = useState<NodePath | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [announce, setAnnounce] = useState('');
  const [pendingFocus, setPendingFocus] = useState<{ key: string; edit: boolean } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const addBtn = useRef<HTMLButtonElement>(null);
  const suggestions = useCommandSuggestions();
  const registered = useRegisteredCommands();
  const commandSources = useCommandSources();

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (n: KCommandNode, path: NodePath, depth: number) => {
      if (!isGroupNode(n)) return;
      n.children.forEach((c, i) => {
        const cp = [...path, i];
        out.push({ path: cp, node: c, depth, setSize: n.children.length, posInSet: i + 1, isDeadline: n.type === 'deadline' && i === 0 });
        if (isGroupNode(c) && !collapsed.has(keyOf(cp))) walk(c, cp, depth + 1);
      });
    };
    walk(root, [], 1);
    return out;
  }, [root, collapsed]);

  const currentKey = p.selected && rows.some((r) => samePath(r.path, p.selected)) ? keyOf(p.selected) : rows[0] ? keyOf(rows[0].path) : null;

  useEffect(() => {
    if (!pendingFocus) return;
    const el = rowRefs.current.get(pendingFocus.key);
    if (!el) return;
    if (pendingFocus.edit) {
      const input = el.querySelector<HTMLElement>('.ab-cmd-edit input, .ab-cmd-edit select');
      (input ?? el).focus();
    } else el.focus();
    setPendingFocus(null);
  }, [pendingFocus, rows]);

  const issuesAt = (path: NodePath) => p.issues.filter((i) => samePath(i.node, path));

  // ---- edits
  const change = (next: KCommandNode, gesture: string, sel: NodePath | null | undefined, focusEdit = false) => {
    if (next === root) return;
    p.onChange(next, gesture, sel);
    p.onDone();
    if (sel) setPendingFocus({ key: keyOf(sel), edit: focusEdit });
  };
  const add = (cmd: KCommandNode) => {
    const at = insertionPoint(root, p.selected);
    const dest = [...at.parent, at.index];
    if (at.parent.length) setCollapsed((s) => {
      const n = new Set(s);
      n.delete(keyOf(at.parent));
      return n;
    });
    change(insertCommand(root, at.parent, at.index, cmd), newGesture('add-step'), dest, !isGroupNode(cmd));
    setAnnounce(`Added ${nodeLabel(cmd)}`);
  };
  const move = (from: NodePath, toParent: NodePath, toIndex: number) => {
    const node = nodeAtPath(root, from);
    const dest = pathAfterMove(root, from, toParent, toIndex);
    if (!node || !dest) return false;
    const next = moveCommand(root, from, toParent, toIndex);
    if (next === root) return false;
    const parent = nodeAtPath(next, dest.slice(0, -1));
    change(next, newGesture('move-step'), dest);
    setAnnounce(
      `Moved ${nodeLabel(node)} to step ${dest[dest.length - 1] + 1}` + (dest.length > 1 && parent ? ` of the ${nodeLabel(parent).toLowerCase()}` : ''),
    );
    return true;
  };
  const keyMove = (from: NodePath, key: MoveKey) => {
    const t = keyboardMove(root, from, key);
    if (!t || !move(from, t.toParent, t.toIndex)) setAnnounce('It cannot move that way');
  };
  const remove = (path: NodePath) => {
    const node = nodeAtPath(root, path);
    if (!node) return;
    const next = removeCommand(root, path);
    const parent = nodeAtPath(next, path.slice(0, -1));
    const i = path[path.length - 1];
    const sel = isGroupNode(parent) && parent.children.length ? [...path.slice(0, -1), Math.min(i, parent.children.length - 1)] : path.length > 1 ? path.slice(0, -1) : null;
    change(next, newGesture('remove-step'), sel);
    if (!sel) p.onSelect(null);
    setAnnounce(`Removed ${nodeLabel(node)}`);
  };
  const setNode = (path: NodePath, cmd: KCommandNode, gesture: string) => p.onChange(replaceCommand(root, path, cmd), gesture, undefined);

  // ---- menus
  const addItems = (): MenuEntry[] => {
    const firstPath = p.pathNames[0] ?? '';
    const firstWaypoint = p.waypointNames?.[0] ?? '';
    return [
      ...(p.allowPaths
        ? [
            { label: 'Path', icon: GLYPH.path, desc: 'Drive a path', onSelect: () => add({ type: 'path', path: firstPath }) } as MenuEntry,
            {
              label: 'Pathfind to waypoint',
              icon: GLYPH.pathfind,
              desc: 'The robot plans its own path from where it is to a linked waypoint',
              onSelect: () => add({ type: 'pathfind', waypoint: firstWaypoint, rotationDeg: 0 }),
            } as MenuEntry,
          ]
        : []),
      { label: 'Named command', icon: GLYPH.named, desc: 'Run a command the robot code registered', onSelect: () => add({ type: 'named', name: '' }) },
      { label: 'Wait', icon: GLYPH.wait, desc: 'Pause for a number of seconds', onSelect: () => add({ type: 'wait', seconds: 0.5 }) },
      { kind: 'sep' },
      ...GROUP_TYPES.map((t): MenuEntry => ({ label: GROUP_LABEL[t], icon: GLYPH[t], desc: GROUP_HINT[t], onSelect: () => add({ type: t, children: [] }) })),
    ];
  };
  const openAdd = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const at = insertionPoint(root, p.selected);
    const where = at.parent.length ? nodeAtPath(root, at.parent) : null;
    setMenu({ x: r.left, y: r.bottom + 4, items: addItems(), label: where ? `Add to the ${nodeLabel(where).toLowerCase()}` : 'Add a step', from: el });
  };
  const rowMenu = (row: Row, el: HTMLElement, x?: number, y?: number) => {
    const r = el.getBoundingClientRect();
    const path = row.path;
    const n = row.node;
    const can = (k: MoveKey) => {
      const t = keyboardMove(root, path, k);
      return !!t && !!pathAfterMove(root, path, t.toParent, t.toIndex);
    };
    const items: MenuEntry[] = [
      { label: 'Move up', shortcut: 'Alt+↑', disabled: !can('up'), onSelect: () => keyMove(path, 'up') },
      { label: 'Move down', shortcut: 'Alt+↓', disabled: !can('down'), onSelect: () => keyMove(path, 'down') },
      { label: 'Move into the group above', shortcut: 'Alt+→', disabled: !can('in'), onSelect: () => keyMove(path, 'in') },
      { label: 'Move out of this group', shortcut: 'Alt+←', disabled: !can('out'), onSelect: () => keyMove(path, 'out') },
      { kind: 'sep' },
      { kind: 'title', label: isGroupNode(n) ? 'Group type' : 'Wrap in a group' },
      ...GROUP_TYPES.map(
        (t): MenuEntry =>
          isGroupNode(n)
            ? { label: GROUP_LABEL[t], checked: n.type === t, onSelect: () => change(replaceCommand(root, path, { type: t, children: n.children }), newGesture('group-type'), path) }
            : { label: GROUP_LABEL[t], icon: GLYPH[t], onSelect: () => change(replaceCommand(root, path, { type: t, children: [n] }), newGesture('wrap'), path) },
      ),
      { kind: 'sep' },
      {
        label: 'Duplicate',
        onSelect: () => {
          const dest = [...path.slice(0, -1), path[path.length - 1] + 1];
          change(insertCommand(root, path.slice(0, -1), path[path.length - 1] + 1, clone(n)), newGesture('duplicate'), dest);
        },
      },
      { label: 'Delete', shortcut: 'Delete', danger: true, onSelect: () => remove(path) },
    ];
    setMenu({ x: x ?? r.right - 8, y: y ?? r.top + 30, items, label: `${nodeLabel(n)} actions`, from: el });
  };

  // ---- keyboard on a row
  const onRowKey = (e: KeyboardEvent<HTMLLIElement>, row: Row, idx: number) => {
    if (e.target !== e.currentTarget) return;
    const focusRow = (i: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (!r) return;
      p.onSelect(r.path);
      rowRefs.current.get(keyOf(r.path))?.focus();
    };
    const k = e.key;
    if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault();
      keyMove(row.path, k === 'ArrowUp' ? 'up' : k === 'ArrowDown' ? 'down' : k === 'ArrowRight' ? 'in' : 'out');
      return;
    }
    const group = isGroupNode(row.node);
    const isCollapsed = collapsed.has(keyOf(row.path));
    switch (k) {
      case 'ArrowDown':
        e.preventDefault();
        focusRow(idx + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusRow(idx - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusRow(0);
        break;
      case 'End':
        e.preventDefault();
        focusRow(rows.length - 1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (group && isCollapsed) toggle(row.path);
        else if (group && (row.node as { children: KCommandNode[] }).children.length) focusRow(idx + 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (group && !isCollapsed && (row.node as { children: KCommandNode[] }).children.length) toggle(row.path);
        else if (row.path.length > 1) {
          const pi = rows.findIndex((r) => samePath(r.path, row.path.slice(0, -1)));
          if (pi >= 0) focusRow(pi);
        }
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        remove(row.path);
        break;
      case 'Enter':
      case 'F2': {
        e.preventDefault();
        const input = e.currentTarget.querySelector<HTMLElement>('.ab-cmd-edit input, .ab-cmd-edit select');
        input?.focus();
        break;
      }
      case 'F10':
        if (e.shiftKey) {
          e.preventDefault();
          rowMenu(row, e.currentTarget);
        }
        break;
      case 'ContextMenu':
        e.preventDefault();
        rowMenu(row, e.currentTarget);
        break;
    }
  };
  const toggle = (path: NodePath) =>
    setCollapsed((s) => {
      const n = new Set(s);
      const k = keyOf(path);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  // ---- drag and drop
  const targetFor = (row: Row, e: DragEvent<HTMLElement>): DropTarget | null => {
    if (!drag) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientY - r.top) / Math.max(1, r.height);
    const parent = row.path.slice(0, -1);
    const i = row.path[row.path.length - 1];
    const n = row.node;
    let t: DropTarget;
    if (isGroupNode(n)) {
      const open = !collapsed.has(keyOf(row.path)) && n.children.length > 0;
      if (f < 0.3) t = { key: keyOf(row.path), zone: 'before', toParent: parent, toIndex: i };
      else if (open) t = { key: keyOf(row.path), zone: 'inside', toParent: row.path, toIndex: 0 };
      else if (f > 0.75) t = { key: keyOf(row.path), zone: 'after', toParent: parent, toIndex: i + 1 };
      else t = { key: keyOf(row.path), zone: 'inside', toParent: row.path, toIndex: n.children.length };
    } else t = f < 0.5 ? { key: keyOf(row.path), zone: 'before', toParent: parent, toIndex: i } : { key: keyOf(row.path), zone: 'after', toParent: parent, toIndex: i + 1 };
    return pathAfterMove(root, drag, t.toParent, t.toIndex) ? t : null;
  };
  const onDragOver = (row: Row | null, e: DragEvent<HTMLElement>) => {
    if (!drag) return;
    const t = row ? targetFor(row, e) : pathAfterMove(root, drag, [], isGroupNode(root) ? root.children.length : 0) ? { key: '#end', zone: 'end' as const, toParent: [], toIndex: isGroupNode(root) ? root.children.length : 0 } : null;
    if (t) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
    if (t?.key !== drop?.key || t?.zone !== drop?.zone) setDrop(t);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (drag && drop) move(drag, drop.toParent, drop.toIndex);
    setDrag(null);
    setDrop(null);
  };

  // ---- render
  const total = p.spans?.get('');
  return (
    <div className="ab-cmdtree">
      <div className="ab-list-head">
        <span className="ab-count">
          {GROUP_HINT.sequential}
          {total ? ` · ${formatSeconds(total.t1)}` : ''}
        </span>
        <button ref={addBtn} type="button" className="btn small" aria-haspopup="menu" aria-expanded={!!menu && menu.from === addBtn.current} onClick={(e) => openAdd(e.currentTarget)}>
          <span aria-hidden>+</span> Add step
        </button>
      </div>
      {rows.length === 0 && (
        <div className={`ab-empty ab-cmd-empty${drop?.zone === 'end' ? ' drop' : ''}`} onDragOver={(e) => onDragOver(null, e)} onDrop={onDrop}>
          {p.emptyText}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="ab-cmd-list" role="tree" aria-label={p.label}>
          {rows.map((row, idx) => {
            const key = keyOf(row.path);
            const sel = samePath(row.path, p.selected);
            const current = key === currentKey;
            const n = row.node;
            const group = isGroupNode(n);
            const isCollapsed = collapsed.has(key);
            const span = p.spans?.get(key);
            const iss = issuesAt(row.path);
            const err = iss.some((i) => i.level === 'error');
            const tab = current ? 0 : -1;
            const source = n.type === 'named' ? commandSources.get(n.name) : undefined;
            return (
              <li
                key={key}
                ref={(el) => {
                  if (el) rowRefs.current.set(key, el);
                  else rowRefs.current.delete(key);
                }}
                role="treeitem"
                aria-level={row.depth}
                aria-setsize={row.setSize}
                aria-posinset={row.posInSet}
                aria-selected={sel}
                aria-expanded={group ? !isCollapsed : undefined}
                aria-label={`${nodeLabel(n)}${group ? `, ${plural((n as { children: KCommandNode[] }).children.length, 'step')}` : ''}${source ? `, from ${source}` : ''}${row.isDeadline ? ', the deadline' : ''}${span ? `, ${formatSeconds(span.t1 - span.t0)}` : ''}${iss.length ? `, ${plural(iss.length, 'problem')}` : ''}`}
                tabIndex={tab}
                className={`ab-cmd${sel ? ' selected' : ''}${group ? ' group' : ''}${drag && samePath(drag, row.path) ? ' dragging' : ''}${drop?.key === key ? ` drop-${drop.zone}` : ''}`}
                style={{ ['--d' as string]: row.depth - 1 }}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('input, select, button')) return;
                  p.onSelect(row.path);
                }}
                onFocus={(e) => {
                  if (e.target === e.currentTarget && !sel) p.onSelect(row.path);
                }}
                onKeyDown={(e) => onRowKey(e, row, idx)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  p.onSelect(row.path);
                  rowMenu(row, e.currentTarget, e.clientX, e.clientY);
                }}
                onDragOver={(e) => onDragOver(row, e)}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null) && drop?.key === key) setDrop(null);
                }}
                onDrop={onDrop}
              >
                <div className="ab-cmd-line">
                  <span
                    className="ab-cmd-grip"
                    draggable
                    title={shortcutLabel('Drag to move (or Alt+arrow keys)')}
                    aria-hidden
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', nodeLabel(n));
                      const li = e.currentTarget.closest('li');
                      if (li) e.dataTransfer.setDragImage(li, 16, 16);
                      setDrag(row.path);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setDrop(null);
                    }}
                  >
                    <svg viewBox="0 0 8 14" aria-hidden>
                      <circle cx="2" cy="3" r="1.2" />
                      <circle cx="6" cy="3" r="1.2" />
                      <circle cx="2" cy="7" r="1.2" />
                      <circle cx="6" cy="7" r="1.2" />
                      <circle cx="2" cy="11" r="1.2" />
                      <circle cx="6" cy="11" r="1.2" />
                    </svg>
                  </span>
                  {group ? (
                    <button type="button" className="ab-cmd-chev" tabIndex={-1} aria-hidden title={isCollapsed ? 'Expand' : 'Collapse'} onClick={() => toggle(row.path)}>
                      <svg className={`ab-chev${isCollapsed ? '' : ' open'}`} viewBox="0 0 10 10" aria-hidden>
                        <path d="M3 1.5L6.5 5 3 8.5" />
                      </svg>
                    </button>
                  ) : (
                    <span className="ab-cmd-chev" aria-hidden />
                  )}
                  <span className={`ab-cmd-icon t-${n.type}`} aria-hidden>
                    {GLYPH[n.type]}
                  </span>
                  <span className="ab-cmd-kind">{group ? GROUP_LABEL[n.type as GroupType] : KIND[n.type]}</span>
                  {source && (
                    <span className="ab-tag" title={`Registered from ${source}`}>
                      {source}
                    </span>
                  )}
                  {row.isDeadline && <span className="ab-tag">Deadline</span>}
                  {isCollapsed && (
                    <span className="ab-cmd-count muted">
                      {plural((n as { children: KCommandNode[] }).children.length, 'step')}
                    </span>
                  )}
                  <span className="ab-cmd-spacer" />
                  {iss.length > 0 && (
                    <span className={`ab-cmd-issue ${err ? 'error' : 'warn'}`} title={iss.map((i) => i.message).join('\n')} aria-hidden>
                      {err ? '✕' : '⚠'}
                    </span>
                  )}
                  {span && (
                    <span className="ab-cmd-time mono" title={`From ${formatSeconds(span.t0)} to ${formatSeconds(span.t1)}`}>
                      {formatSeconds(span.t1 - span.t0)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn ghost icon small ab-cmd-more"
                    tabIndex={-1}
                    aria-label={`${nodeLabel(n)} actions`}
                    title="More actions (Shift+F10)"
                    onClick={(e) => {
                      p.onSelect(row.path);
                      rowMenu(row, e.currentTarget.closest('li') as HTMLElement);
                    }}
                  >
                    <span aria-hidden>⋯</span>
                  </button>
                </div>
                {!group && (
                  <div className="ab-cmd-edit">
                    {n.type === 'path' && (
                      <select
                        className="select small"
                        aria-label="Path to drive"
                        tabIndex={tab}
                        value={n.path}
                        onChange={(e) => {
                          setNode(row.path, { type: 'path', path: e.target.value }, newGesture('step-path'));
                          p.onDone();
                        }}
                      >
                        {(!n.path || !p.pathNames.includes(n.path)) && <option value={n.path}>{n.path ? `${n.path} (missing)` : 'Choose a path'}</option>}
                        {p.pathNames.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    )}
                    {n.type === 'pathfind' && (
                      <>
                        <select
                          className="select small"
                          aria-label="Waypoint to drive to"
                          tabIndex={tab}
                          value={n.waypoint}
                          onChange={(e) => {
                            setNode(row.path, { type: 'pathfind', waypoint: e.target.value, rotationDeg: n.rotationDeg }, newGesture('step-waypoint'));
                            p.onDone();
                          }}
                        >
                          {(!n.waypoint || !(p.waypointNames ?? []).includes(n.waypoint)) && (
                            <option value={n.waypoint}>{n.waypoint ? `${n.waypoint} (missing)` : (p.waypointNames ?? []).length ? 'Choose a waypoint' : 'Link a waypoint first'}</option>
                          )}
                          {(p.waypointNames ?? []).map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                        <NumberField
                          className="row ab-cmd-facing"
                          label="Facing"
                          unit="°"
                          value={n.rotationDeg}
                          min={-180}
                          max={180}
                          step={15}
                          bigStep={45}
                          decimals={1}
                          inputTabIndex={tab}
                          onChange={(v, g) => setNode(row.path, { type: 'pathfind', waypoint: n.waypoint, rotationDeg: v ?? 0 }, g)}
                          onDone={p.onDone}
                        />
                      </>
                    )}
                    {n.type === 'named' && (
                      <NameCombo
                        label="Command name"
                        hideLabel
                        value={n.name}
                        placeholder="Command name"
                        suggestions={suggestions}
                        known={registered.names}
                        inputTabIndex={tab}
                        onChange={(v, g) => setNode(row.path, { type: 'named', name: v }, g)}
                        onDone={p.onDone}
                      />
                    )}
                    {n.type === 'wait' && (
                      <NumberField
                        label="Wait time"
                        hideLabel
                        unit="s"
                        value={n.seconds}
                        min={0}
                        step={0.1}
                        bigStep={1}
                        decimals={2}
                        inputTabIndex={tab}
                        onChange={(v, g) => setNode(row.path, { type: 'wait', seconds: v ?? 0 }, g)}
                        onDone={p.onDone}
                      />
                    )}
                  </div>
                )}
                {group && (sel || n.type === 'deadline' || n.type === 'race') && <div className="ab-cmd-hint">{GROUP_HINT[n.type as GroupType]}</div>}
                {group && !isCollapsed && (n as { children: KCommandNode[] }).children.length === 0 && <div className="ab-cmd-hint">Empty: drag steps here or select it and add a step</div>}
                {iss.length > 0 && (
                  <ul className="ab-cmd-msgs">
                    {iss.map((i, k) => (
                      <li key={k} className={`ab-msg ${i.level === 'error' ? 'error' : 'warn'}`}>
                        <span aria-hidden>{i.level === 'error' ? '✕' : '⚠'}</span>
                        <span>{i.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 0 && drag && (
        <div className={`ab-cmd-enddrop${drop?.zone === 'end' ? ' drop' : ''}`} onDragOver={(e) => onDragOver(null, e)} onDrop={onDrop}>
          Drop here to move it to the end
        </div>
      )}
      <p className="ab-keys hint">
        <span className="kbd">Alt</span>+<span className="kbd">↑</span>/<span className="kbd">↓</span> move a step, <span className="kbd">Alt</span>+<span className="kbd">→</span>/
        <span className="kbd">←</span> into or out of a group
      </p>
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {menu && (
        <PopupMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          label={menu.label}
          minWidth={240}
          onClose={() => setMenu(null)}
          returnFocus={() => (currentKey ? rowRefs.current.get(currentKey) : addBtn.current) ?? addBtn.current}
        />
      )}
    </div>
  );
}

/** The command tree of an auto (store-connected). */
export function CommandTree({ autoName }: { autoName: string }) {
  const auto = useAutoBuilder((s) => s.files[fileKey('auto', autoName)]?.doc as KAuto | undefined);
  const files = useAutoBuilder((s) => s.files);
  const selection = useAutoBuilder((s) => s.selection);
  const select = useAutoBuilder((s) => s.select);
  const { edit, done } = useAutoEditor(autoName);
  const timeline = useAutoTimeline(autoName);
  const registered = useRegisteredCommands();
  const pathNames = useMemo(
    () =>
      Object.values(files)
        .filter((e) => e.kind === 'path')
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b)),
    [files],
  );
  const linked = useAutoBuilder((s) => s.project.linkedWaypoints);
  const waypointNames = useMemo(() => Object.keys(linked ?? {}).sort((a, b) => a.localeCompare(b)), [linked]);
  const issues = useMemo(() => {
    if (!auto) return [];
    const own = validateCommandTree(auto.command, new Set(pathNames), registered.names, new Set(waypointNames));
    const seen = new Set(own.map((i) => `${keyOf(i.node)}|${i.message}`));
    const extra = (timeline?.issues ?? []).filter((i) => !seen.has(`${keyOf(i.node)}|${i.message}`) && !own.some((o) => samePath(o.node, i.node) && o.level === 'error'));
    return [...own, ...extra];
  }, [auto, pathNames, waypointNames, registered, timeline]);
  const spans = useMemo(() => (timeline ? nodeSpans(timeline.items) : undefined), [timeline]);
  if (!auto) return null;
  const selected = selection.kind === 'command' ? selection.node : null;
  return (
    <CommandTreeEditor
      root={auto.command}
      onChange={(next, g, sel) =>
        edit((a) => ({ ...a, command: next }), g, sel === undefined ? undefined : sel ? { kind: 'command', node: sel } : { kind: 'none' })
      }
      onDone={done}
      selected={selected}
      onSelect={(n) => select(n ? { kind: 'command', node: n } : { kind: 'none' })}
      allowPaths
      pathNames={pathNames}
      waypointNames={waypointNames}
      issues={issues}
      spans={spans}
      label={`Steps of ${autoName}`}
      emptyText="No steps yet. Add a path to drive, then commands and waits around it."
    />
  );
}

/** Command tree of one event marker (no paths allowed); local selection. */
export function MarkerCommandTree({ root, onChange, onDone, markerName }: { root: KCommandNode; onChange(next: KCommandNode, g: string): void; onDone(): void; markerName: string }) {
  const [selected, setSelected] = useState<NodePath | null>(null);
  const registered = useRegisteredCommands();
  const issues = useMemo(() => {
    const own = validateCommandTree(root, new Set(), registered.names).filter(
      (i) => !i.message.startsWith('Path ') && !i.message.startsWith('Waypoint ') && i.message !== 'Two paths cannot run at the same time' && i.message !== 'Choose a waypoint for this step',
    );
    const paths: CommandIssue[] = [];
    const walk = (n: KCommandNode, p: NodePath) => {
      if (n.type === 'path' || n.type === 'pathfind') paths.push({ level: 'error', node: p, message: 'A marker cannot drive a path' });
      if (isGroupNode(n)) n.children.forEach((c, i) => walk(c, [...p, i]));
    };
    walk(root, []);
    return [...own.filter((i) => i.message !== 'Choose a path for this step'), ...paths];
  }, [root, registered]);
  return (
    <CommandTreeEditor
      root={root}
      onChange={(next, g, sel) => {
        onChange(next, g);
        if (sel !== undefined) setSelected(sel);
      }}
      onDone={onDone}
      selected={selected}
      onSelect={setSelected}
      allowPaths={false}
      pathNames={[]}
      issues={issues}
      label={`Commands of marker ${markerName}`}
      emptyText="No commands yet. Add a named command or a wait."
    />
  );
}

