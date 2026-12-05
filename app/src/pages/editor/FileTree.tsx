// Explorer of the Code Editor: the project folder as a tree (folders first), loaded as folders open.  Enter or a
// click opens a file; right-click (or Shift+F10) offers New file, New folder, Rename, Delete (to the Recycle Bin, or
// the Trash on a Mac), Copy path, and Show in folder (Show in Finder).  Build output and tool folders (.git, .gradle,
// .idea, build) are hidden unless asked.  Delete is the Delete key, and also Command+Backspace on a Mac (the Finder's
// Move to Trash key; a Mac keyboard's Delete key is Backspace).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { native, ipcErrorText } from '../../lib/ipc';
import { askConfirm, askText } from '../../components/Modal';
import { notify } from '../../components/toast';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { Icon } from '../../components/icons';
import { joinPath } from '../../lib/paths';
import { baseName, deletedOnDisk, dirtyFilesUnder, normPath, openFile, renamedOnDisk, useEditor, withAutoSavePaused } from './editorStore';
import { newFileTemplate } from './templates';
import { editorKeys } from './editorKeys';
import { IS_MAC, osWord, showInFolderLabel } from '../../lib/platform';

const HIDDEN = new Set(['.git', '.gradle', '.idea', 'build', '.vscode', 'node_modules', '.DS_Store']);

/** "A", "A and B", or "A, B, and C" (Oxford comma). */
function listNames(names: string[]): string {
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

interface Entry {
  name: string;
  path: string;
  dir: boolean;
}

interface Row extends Entry {
  depth: number;
  open: boolean;
}

const sep = (dir: string) => (dir.includes('\\') ? '\\' : '/');
const parentOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')));

export function FileTree({ root, showHidden, expanded, setExpanded }: { root: string; showHidden: boolean; expanded: string[]; setExpanded(v: string[]): void }) {
  const [children, setChildren] = useState<Record<string, Entry[]>>({});
  const [focus, setFocus] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entry: Entry | null } | null>(null);
  const treeVersion = useEditor((s) => s.treeVersion);
  const active = useEditor((s) => s.active);
  // A joined string, so the tree re-renders only when the set of unsaved files changes (a new array on every store
  // change, as each keystroke bumps `edits`, would re-render the whole tree per key).
  const dirtyKey = useEditor((s) =>
    s.open
      .filter((f) => f.dirty)
      .map((f) => normPath(f.path))
      .join('|'),
  );
  const dirty = useMemo(() => (dirtyKey ? dirtyKey.split('|') : []), [dirtyKey]);
  const list = useRef<HTMLUListElement>(null);
  /** The row to focus once the tree has reloaded (see the effect after moveFocus). */
  const focusAfterReload = useRef<string | null>(null);
  const openSet = useMemo(() => new Set(expanded.map(normPath)), [expanded]);

  const read = useCallback(
    async (dir: string): Promise<Entry[]> => {
      try {
        const items = await native.fs.listDir(dir);
        return items.filter((i) => showHidden || !HIDDEN.has(i.name)).map((i) => ({ name: i.name, dir: i.dir, path: joinPath(dir, i.name) }));
      } catch {
        return [];
      }
    },
    [showHidden],
  );
  const load = useCallback(
    async (dir: string) => {
      const entries = await read(dir);
      setChildren((c) => ({ ...c, [normPath(dir)]: entries }));
    },
    [read],
  );

  // (Re)load the root and every open folder when the tree changes on disk or the hidden filter changes.  The old rows
  // stay until the new ones are read, so the list (and the focused row in it) is never swapped for "Loading…" and a
  // keyboard user keeps their place after New, Rename, or Delete.
  /** The folders being read (normPath), so a folder is not read twice at once. */
  const reading = useRef(new Set<string>());
  useEffect(() => {
    let cancelled = false;
    const dirs = [root, ...expanded];
    const keys = dirs.map(normPath);
    keys.forEach((k) => reading.current.add(k));
    void Promise.all(dirs.map(async (d) => [normPath(d), await read(d)] as const)).then((pairs) => {
      keys.forEach((k) => reading.current.delete(k));
      if (cancelled) return;
      // A folder opened while this read the others is read by the effect below, once these rows are in.
      setChildren(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, treeVersion, showHidden]);

  // A folder opened that has not been read: a click on it, or a folder opened from outside the tree (the first visit
  // opens the TeamCode package after the root was read, which left the open folders empty).
  useEffect(() => {
    for (const d of expanded) {
      const k = normPath(d);
      if (k in children || reading.current.has(k)) continue;
      reading.current.add(k);
      void load(d).finally(() => reading.current.delete(k));
    }
  }, [expanded, children, load]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (dir: string, depth: number) => {
      for (const e of children[normPath(dir)] ?? []) {
        const open = e.dir && openSet.has(normPath(e.path));
        out.push({ ...e, depth, open });
        if (open) walk(e.path, depth + 1);
      }
    };
    walk(root, 0);
    return out;
  }, [children, openSet, root]);

  const toggle = (e: Entry, force?: boolean) => {
    const isOpen = openSet.has(normPath(e.path));
    const want = force ?? !isOpen;
    if (want === isOpen) return;
    // An open folder that was not read yet is read by the effect above.
    if (want) setExpanded([...expanded, e.path]);
    else setExpanded(expanded.filter((p) => normPath(p) !== normPath(e.path)));
  };

  const activate = (e: Entry) => (e.dir ? toggle(e) : void openFile(e.path));

  // -------------------------------------------------------------- file actions
  const validName = (v: string) => (!v.trim() ? 'Type a name' : /[<>:"|?*\\/]/.test(v) ? 'A name cannot contain < > : " | ? * \\ or /' : null);
  const newItem = async (where: Entry | null, folder: boolean) => {
    const dir = where ? (where.dir ? where.path : parentOf(where.path)) : root;
    const name = await askText({
      title: folder ? 'New folder' : 'New file',
      label: folder ? 'Folder name' : 'File name (a .java file starts from an OpMode template when its name ends in "TeleOp" or "Auto")',
      placeholder: folder ? 'subsystems' : 'MyTeleOp.java',
      okLabel: 'Create',
      validate: validName,
    });
    if (!name) return;
    const path = joinPath(dir, name.trim());
    try {
      if (await native.fs.exists(path)) return notify(`${name} already exists here.`, 'warn');
      if (folder) await native.fs.mkdir(path);
      else await native.fs.writeText(path, newFileTemplate(path));
      if (where?.dir) toggle(where, true);
      // A new folder takes the tree's focus; a new file opens in the editor, which takes it.
      if (folder) focusAfterReload.current = path;
      useEditor.setState((s) => ({ treeVersion: s.treeVersion + 1 }));
      if (!folder) void openFile(path);
    } catch (e) {
      notify(ipcErrorText(e), 'err', { title: 'Could not create it' });
    }
  };
  const rename = async (e: Entry) => {
    const name = await askText({ title: `Rename ${e.name}`, label: 'New name', initial: e.name, okLabel: 'Rename', validate: validName });
    if (!name || name === e.name) return;
    const to = joinPath(parentOf(e.path), name.trim());
    try {
      await native.fs.rename(e.path, to);
      // Open folders at or inside the renamed one keep their open state under the new name.
      if (e.dir) {
        const from = normPath(e.path);
        setExpanded(expanded.map((p) => (normPath(p) === from || normPath(p).startsWith(from + '\\') ? to + p.slice(e.path.length) : p)));
      }
      focusAfterReload.current = to;
      renamedOnDisk(e.path, to);
      if (/\.java$/i.test(e.name) && /\.java$/i.test(name)) notify('Renamed. Java needs the class name to match the file name: rename the class too.', 'info');
    } catch (err) {
      notify(ipcErrorText(err), 'err', { title: 'Could not rename' });
    }
  };
  const remove = async (e: Entry) => {
    // The Recycle Bin (the Trash on a Mac) gets the saved files only: say which open tabs have unsaved changes that
    // would be lost.
    const lost = dirtyFilesUnder(e.path).map((f) => baseName(f.path));
    const bin = osWord('trash');
    const base = e.dir ? `The folder and everything in it go to the ${bin}. You can restore them from there.` : `You can restore it from the ${bin}.`;
    // Auto save waits while the question is open, so the edits it says will be lost are not written behind it.
    const ok = await withAutoSavePaused(() =>
      askConfirm({
        title: `Move ${e.name} to the ${bin}?`,
        message: lost.length ? `${base} ${listNames(lost)} ha${lost.length === 1 ? 's' : 've'} unsaved changes that will be lost.` : base,
        okLabel: `Move to ${bin}`,
        danger: true,
      }),
    );
    if (!ok) return;
    try {
      // The focus goes to the next row after the deleted item (and what it held), else the one before it.
      const i = rows.findIndex((r) => r.path === e.path);
      const inside = (p: string) => normPath(p).startsWith(normPath(e.path) + '\\');
      const next = i < 0 ? undefined : (rows.slice(i + 1).find((r) => !inside(r.path)) ?? rows[i - 1]);
      await native.fs.trash(e.path);
      focusAfterReload.current = next?.path ?? null;
      deletedOnDisk(e.path);
    } catch (err) {
      notify(ipcErrorText(err), 'err', { title: 'Could not delete' });
    }
  };

  const menuItems = (e: Entry | null): MenuEntry[] => [
    { label: 'New file…', icon: <Icon name="file" size={14} />, onSelect: () => void newItem(e, false) },
    { label: 'New folder…', icon: <Icon name="folder" size={14} />, onSelect: () => void newItem(e, true) },
    ...(e
      ? ([
          { kind: 'sep' },
          { label: 'Rename…', icon: <Icon name="pencil" size={14} />, shortcut: 'F2', onSelect: () => void rename(e) },
          { label: 'Delete', icon: <Icon name="trash" size={14} />, shortcut: editorKeys().deleteFile, danger: true, onSelect: () => void remove(e) },
          { kind: 'sep' },
          { label: 'Copy path', icon: <Icon name="copy" size={14} />, onSelect: () => void navigator.clipboard.writeText(e.path) },
          { label: showInFolderLabel(), icon: <Icon name="external" size={14} />, onSelect: () => void native.shell.showItemInFolder(e.path) },
        ] as MenuEntry[])
      : []),
  ];

  // -------------------------------------------------------------- keyboard (tree pattern)
  const focused = rows.find((r) => r.path === focus) ?? rows[0];
  const moveFocus = (r: Row | undefined) => {
    if (!r) return;
    setFocus(r.path);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(r.path)}"]`)?.focus());
  };
  // After New folder, Rename, or Delete reloads the tree, the focus goes to the new or renamed item (or the row after
  // a deleted one), unless the student already moved it elsewhere (the focus is not on the page body or in the tree).
  useEffect(() => {
    const want = focusAfterReload.current;
    if (!want) return;
    const r = rows.find((x) => normPath(x.path) === normPath(want));
    if (!r) return;
    focusAfterReload.current = null;
    const ae = document.activeElement;
    if (ae && ae !== document.body && !list.current?.contains(ae)) return;
    moveFocus(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const onKeyDown = (ev: KeyboardEvent) => {
    if (!focused) return;
    const i = rows.indexOf(focused);
    const k = ev.key;
    if (k === 'ArrowDown') moveFocus(rows[i + 1]);
    else if (k === 'ArrowUp') moveFocus(rows[i - 1]);
    else if (k === 'Home') moveFocus(rows[0]);
    else if (k === 'End') moveFocus(rows[rows.length - 1]);
    else if (k === 'ArrowRight') {
      if (focused.dir && !focused.open) toggle(focused, true);
      else if (focused.dir) moveFocus(rows[i + 1]);
    } else if (k === 'ArrowLeft') {
      if (focused.dir && focused.open) toggle(focused, false);
      else moveFocus(rows.slice(0, i).reverse().find((r) => r.depth === focused.depth - 1));
    } else if (k === 'Enter' || k === ' ') activate(focused);
    else if (k === 'F2') void rename(focused);
    else if (k === 'Delete' || (IS_MAC && k === 'Backspace' && ev.metaKey)) void remove(focused);
    else if ((k === 'F10' && ev.shiftKey) || k === 'ContextMenu') {
      const r = list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(focused.path)}"]`)?.getBoundingClientRect();
      if (r) setMenu({ x: r.left + 24, y: r.bottom, entry: focused });
    } else return;
    ev.preventDefault();
  };

  const onContext = (ev: MouseEvent, e: Entry | null) => {
    ev.preventDefault();
    ev.stopPropagation();
    setMenu({ x: ev.clientX, y: ev.clientY, entry: e });
  };

  return (
    <div className="ed-tree-wrap" onContextMenu={(ev) => onContext(ev, null)}>
      {rows.length === 0 ? (
        <p className="hint ed-tree-empty">{children[normPath(root)] ? 'This folder is empty.' : 'Loading…'}</p>
      ) : (
        <ul className="ed-tree" role="tree" aria-label="Project files" ref={list} onKeyDown={onKeyDown}>
          {rows.map((r) => {
            const isActive = !!active && normPath(active) === normPath(r.path);
            const isDirty = dirty.includes(normPath(r.path));
            return (
              <li
                key={r.path}
                role="treeitem"
                aria-level={r.depth + 1}
                aria-expanded={r.dir ? r.open : undefined}
                aria-selected={isActive}
                data-path={r.path}
                tabIndex={r === focused ? 0 : -1}
                className={`ed-tree-row ${isActive ? 'active' : ''}`}
                style={{ paddingLeft: 8 + r.depth * 14 }}
                onClick={() => {
                  setFocus(r.path);
                  activate(r);
                }}
                onContextMenu={(ev) => onContext(ev, r)}
                title={r.path}
              >
                <span className={`ed-tree-chev ${r.open ? 'open' : ''}`} aria-hidden>
                  {r.dir ? <Icon name="chevron" size={12} /> : null}
                </span>
                <span className={`ed-file-icon ${r.dir ? 'dir' : fileTone(r.name)}`} aria-hidden>
                  <Icon name={r.dir ? 'folder' : fileIcon(r.name)} size={14} />
                </span>
                <span className="ed-tree-name">{r.name}</span>
                {isDirty && (
                  <span className="ed-dirty-dot" aria-label="unsaved changes" title="Unsaved changes">
                    ●
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menuItems(menu.entry)} onClose={() => setMenu(null)} label={menu.entry ? menu.entry.name : 'Project folder'} />}
    </div>
  );
}

export function fileIcon(name: string) {
  if (/\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i.test(name)) return 'camera' as const;
  if (/\.(md|markdown|txt)$/i.test(name)) return 'book' as const;
  if (/\.(java|kt|kts|gradle|json|xml|js|ts)$/i.test(name)) return 'code' as const;
  return 'file' as const;
}

export function fileTone(name: string): string {
  if (/\.java$/i.test(name)) return 'java';
  if (/\.(gradle|kts)$/i.test(name)) return 'gradle';
  if (/\.(md|markdown)$/i.test(name)) return 'md';
  if (/\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i.test(name)) return 'img';
  return '';
}
