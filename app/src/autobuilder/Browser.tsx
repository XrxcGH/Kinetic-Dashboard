// Auto Builder project browser: Paths / Autos tabs, search, folders, new / duplicate / rename / move / delete, unsaved
// dots, robot sync marks with the conflict view, files only on the robot, and files that could not be read.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { KAuto, KPath } from '@shared/protocol';
import { askText } from '../components/Modal';
import { PopupMenu, useMenu, type MenuEntry } from '../components/Menu';
import { openConflict } from './ConflictDialog';
import { AbIcon } from './icons';
import { deleteFile, duplicateFile, newFile, renameFile } from './files/fileActions';
import { exportFile } from './files/exportFiles';
import { getFromRobot, robotOnlyFiles, takeRobotCopy } from './files/robotSync';
import { importFile } from './files/importFiles';
import { sendThisCopy } from './files/sendToRobot';
import { askAboutMark, useDiskMarks } from './files/followDisk';
import { folderFor, folderNameError, groupByFolder, type BrowserItem } from './ioCore';
import { otherFolders } from './panels/hooks';
import { SYNC_TEXT } from './Toolbar';
import { useAutoBuilder, type DocEntry, type FileKey, type FileKind, type RobotSync } from './store';
import { IS_MAC } from '../lib/platform';

interface Item extends BrowserItem {
  key: FileKey;
  dirty: boolean;
  sync: RobotSync;
}

const TAB_KEY = 'kinetic.autoBuilder.browserTab';
const FOLDED_KEY = 'kinetic.autoBuilder.folded';

function readTab(): FileKind {
  try {
    return localStorage.getItem(TAB_KEY) === 'auto' ? 'auto' : 'path';
  } catch {
    return 'path';
  }
}
function readFolded(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function moveToFolder(kind: FileKind, name: string, current: string | null) {
  const v = await askText({
    title: `Move ${name} to a folder`,
    label: 'Folder (leave empty for none)',
    initial: current ?? '',
    okLabel: 'Move',
    validate: (t) => (t.trim().length > 64 ? 'Use at most 64 characters' : null),
  });
  if (v === null) return;
  const s = useAutoBuilder.getState();
  const folder = folderFor(v, otherFolders(kind, name));
  if (kind === 'path') s.editPath(name, (p) => (p.folder ?? null) === folder ? p : ({ ...p, folder } as KPath));
  else s.editAuto(name, (a) => (a.folder ?? null) === folder ? a : ({ ...a, folder } as KAuto));
}

async function renameFolder(kind: FileKind, from: string) {
  const folders = (Object.values(useAutoBuilder.getState().files) as DocEntry[]).filter((e) => e.kind === kind).map((e) => e.doc.folder);
  const v = await askText({ title: `Rename the folder ${from}`, label: 'Folder name', initial: from, okLabel: 'Rename', validate: (t) => folderNameError(t, from, folders) });
  if (v === null || v.trim() === from) return;
  const to = v.trim();
  const s = useAutoBuilder.getState();
  for (const e of Object.values(s.files) as DocEntry[]) {
    if (e.kind !== kind || (e.doc.folder ?? null) !== from) continue;
    if (kind === 'path') s.editPath(e.name, (p) => ({ ...p, folder: to }));
    else s.editAuto(e.name, (a) => ({ ...a, folder: to }));
  }
}

export function Browser({ id }: { id?: string }) {
  const files = useAutoBuilder((s) => s.files);
  const active = useAutoBuilder((s) => s.active);
  const setActive = useAutoBuilder((s) => s.setActive);
  const robotFiles = useAutoBuilder((s) => s.robotFiles);
  const location = useAutoBuilder((s) => s.location);
  const loadErrors = useAutoBuilder((s) => s.loadErrors);
  const projectDirty = useAutoBuilder((s) => s.projectEntry.dirty);
  const projectSync = useAutoBuilder((s) => s.projectRobotSync);
  const diskMarks = useDiskMarks((s) => s.marks);
  const setDialog = useAutoBuilder((s) => s.setDialog);
  const [tab, setTabState] = useState<FileKind>(readTab);
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState<string[]>(readFolded);
  const menu = useMenu();
  const [menuItems, setMenuItems] = useState<MenuEntry[]>([]);
  const [menuLabel, setMenuLabel] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const tabsId = useId();

  const setTab = (t: FileKind) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* ignore */
    }
  };
  // Opening a file of the other kind (Ctrl+D, examples, import) shows its tab.
  const activeKind = active ? (active.startsWith('auto:') ? 'auto' : 'path') : null;
  useEffect(() => {
    if (activeKind) setTabState(activeKind);
  }, [active, activeKind]);

  const toggleFolder = (k: string) => {
    const next = folded.includes(k) ? folded.filter((f) => f !== k) : [...folded, k];
    setFolded(next);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const counts = useMemo(() => {
    let path = 0;
    let auto = 0;
    for (const e of Object.values(files) as DocEntry[]) e.kind === 'path' ? path++ : auto++;
    return { path, auto };
  }, [files]);

  const items: Item[] = useMemo(
    () =>
      (Object.entries(files) as [FileKey, DocEntry][])
        .filter(([, e]) => e.kind === tab)
        .map(([key, e]) => ({ key, name: e.name, folder: e.doc.folder ?? null, dirty: e.dirty, sync: e.robotSync })),
    [files, tab],
  );
  const groups = useMemo(() => groupByFolder(items, query), [items, query]);
  const robotOnly = useMemo(() => robotOnlyFiles(location.kind === 'robot' ? null : robotFiles, files).filter((f) => f.kind === tab), [robotFiles, files, tab, location]);
  const tabErrors = loadErrors.filter((e) => (tab === 'path' ? e.path.startsWith('paths/') : e.path.startsWith('autos/')));
  const projectError = loadErrors.find((e) => !e.path.includes('/'));
  const remote = location.kind !== 'robot';

  const fileMenu = (it: Item): MenuEntry[] => {
    const differs = it.sync === 'differs';
    return [
      { label: 'Open', onSelect: () => setActive(it.key) },
      { label: 'Rename…', onSelect: () => void renameFile(it.key), shortcut: 'F2' },
      { label: 'Duplicate', onSelect: () => duplicateFile(it.key), shortcut: 'Ctrl+D' },
      { label: 'Move to a folder…', onSelect: () => void moveToFolder(tab, it.name, it.folder) },
      { label: 'Export a copy…', onSelect: () => void exportFile(it.key) },
      ...(remote
        ? ([
            { kind: 'sep' },
            ...(differs
              ? ([
                  { label: 'Compare with the robot…', onSelect: () => openConflict(it.key) },
                  { label: 'Use the robot copy', onSelect: () => void takeRobotCopy(it.key) },
                ] as MenuEntry[])
              : []),
            { label: 'Send this copy to the robot', onSelect: () => void sendThisCopy(it.key) },
          ] as MenuEntry[])
        : []),
      { kind: 'sep' },
      { label: 'Delete…', danger: true, onSelect: () => void deleteFile(it.key), shortcut: 'Delete' },
    ];
  };

  const openMenu = (items: MenuEntry[], label: string, x: number, y: number) => {
    setMenuItems(items);
    setMenuLabel(label);
    menu.openAt(x, y);
  };

  const onRowKey = (e: ReactKeyboardEvent<HTMLButtonElement>, it: Item) => {
    if (e.key === 'F2') {
      e.preventDefault();
      void renameFile(it.key);
    } else if (e.key === 'Delete' || (IS_MAC && e.key === 'Backspace')) {
      // macOS: the key labeled delete sends Backspace (Delete is fn+delete there).
      e.preventDefault();
      void deleteFile(it.key);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.ab-row-main') ?? []);
      const i = rows.indexOf(e.currentTarget);
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      openMenu(fileMenu(it), it.name, r.left + 24, r.bottom);
    }
  };

  const syncMark = (sync: RobotSync, key: FileKey | 'project') =>
    remote && (sync === 'differs' || sync === 'local-only') ? (
      sync === 'differs' ? (
        <button type="button" className="ab-sync-mark ab-sync-differs" title={`${SYNC_TEXT[sync]}: compare`} aria-label={`${SYNC_TEXT[sync]}: compare`} onClick={() => openConflict(key)}>
          <AbIcon name="warn" size={14} />
        </button>
      ) : (
        <span className="ab-sync-mark ab-sync-local" role="img" title={SYNC_TEXT[sync]} aria-label={SYNC_TEXT[sync]}>
          <AbIcon name="robot" size={14} />
        </span>
      )
    ) : null;

  /** The project folder has another version, or none any more: click to choose. */
  const diskMark = (key: FileKey | 'project') => {
    const mark = diskMarks[key];
    if (!mark) return null;
    const text = mark === 'gone' ? 'Deleted from the folder: save it again?' : 'Another version is in the folder: choose';
    return (
      <button type="button" className="ab-sync-mark ab-sync-differs" title={text} aria-label={text} onClick={() => void askAboutMark(key)}>
        <AbIcon name="folder" size={14} />
      </button>
    );
  };

  const kindWord = tab === 'path' ? 'path' : 'auto';
  const kindPlural = tab === 'path' ? 'paths' : 'autos';

  return (
    <nav className="ab-browser" id={id} aria-label="Project files">
      <div className="ab-browser-head">
        <div className="ab-browser-tabs" role="tablist" aria-label="File type">
          {(['path', 'auto'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`${tabsId}-${k}`}
              aria-selected={tab === k}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tab === k ? 0 : -1}
              className={`ab-browser-tab${tab === k ? ' active' : ''}`}
              onClick={() => setTab(k)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const n = k === 'path' ? 'auto' : 'path';
                  setTab(n);
                  (e.currentTarget.parentElement?.querySelector(`#${CSS.escape(`${tabsId}-${n}`)}`) as HTMLElement | null)?.focus();
                }
              }}
            >
              <AbIcon name={k === 'path' ? 'path' : 'auto'} />
              {k === 'path' ? 'Paths' : 'Autos'}
              <span className="ab-sh-count">{counts[k]}</span>
            </button>
          ))}
        </div>
        <div className="ab-browser-search">
          <label htmlFor={searchId} className="sr-only">
            Search {kindPlural}
          </label>
          <AbIcon name="search" className="ab-search-icon" />
          <input
            id={searchId}
            className="input small"
            type="search"
            placeholder={`Search ${kindPlural}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                listRef.current?.querySelector<HTMLButtonElement>('.ab-row-main')?.focus();
              }
            }}
          />
          <button type="button" className="btn small primary icon" onClick={() => void newFile(tab)} aria-label={`New ${kindWord}`} title={`New ${kindWord}`}>
            <AbIcon name="plus" />
          </button>
        </div>
      </div>

      <div className="ab-browser-body" id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`} ref={listRef}>
        <div className="ab-row ab-row-project">
          <button type="button" className="ab-row-main" onClick={() => setDialog({ kind: 'project', tab: 'robot' })} title="Robot, constraints, field, controller, and no-go areas">
            <AbIcon name="gear" />
            <span className="ab-row-name">Project settings</span>
            {projectDirty && (
              <span className="ab-sh-unsaved" title="Unsaved">
                <span className="ab-dot" aria-hidden />
                <span className="sr-only">Unsaved</span>
              </span>
            )}
          </button>
          {diskMark('project')}
          {syncMark(projectSync, 'project')}
        </div>
        {projectError && (
          <div className="ab-sh-msg ab-sh-msg-err ab-browser-msg" role="status">
            <AbIcon name="warn" />
            <span>
              kinetic.project.json could not be read ({projectError.error}). Defaults are used; saving replaces it.
            </span>
          </div>
        )}

        {groups.length === 0 && !robotOnly.length && (
          <div className="ab-browser-empty">
            {query ? (
              <p>No {kindPlural} match “{query}”.</p>
            ) : (
              <>
                <p className="ab-browser-empty-title">No {kindPlural} yet</p>
                <p className="ab-browser-empty-hint">
                  {tab === 'path' ? 'A path is one drive: waypoints, rotation, and markers.' : 'An auto runs paths, named commands, and waits in order.'}
                </p>
                <div className="ab-browser-empty-actions">
                  <button type="button" className="btn small primary" onClick={() => void newFile(tab)}>
                    <AbIcon name="plus" />
                    New {kindWord}
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => void importFile()}>
                    <AbIcon name="importFile" />
                    Import
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {groups.map((g) => {
          const fk = `${tab}:${g.folder ?? ''}`;
          const isFolded = g.folder !== null && folded.includes(fk) && !query;
          return (
            <section key={fk} className="ab-group" aria-label={g.folder ?? `${tab === 'path' ? 'Paths' : 'Autos'} without a folder`}>
              {g.folder !== null && (
                <div className="ab-folder">
                  <button type="button" className="ab-folder-btn" aria-expanded={!isFolded} onClick={() => toggleFolder(fk)}>
                    <AbIcon name={isFolded ? 'chevronRight' : 'chevronDown'} size={14} />
                    <AbIcon name="folder" />
                    <span className="ab-folder-name">{g.folder}</span>
                    <span className="ab-sh-count">{g.items.length}</span>
                  </button>
                  <button
                    type="button"
                    className="ab-row-more"
                    aria-label={`Folder ${g.folder} actions`}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu(
                        [
                          { label: `New ${kindWord} here…`, onSelect: () => void newFile(tab, g.folder) },
                          { label: 'Rename the folder…', onSelect: () => void renameFolder(tab, g.folder!) },
                        ],
                        `Folder ${g.folder}`,
                        r.left,
                        r.bottom + 2,
                      );
                    }}
                  >
                    <AbIcon name="more" />
                  </button>
                </div>
              )}
              {!isFolded && (
                <ul className={`ab-list${g.folder !== null ? ' ab-list-nested' : ''}`}>
                  {g.items.map((it) => (
                    <li
                      key={it.key}
                      className={`ab-row${it.key === active ? ' active' : ''}`}
                      onContextMenu={(e: ReactMouseEvent) => {
                        e.preventDefault();
                        openMenu(fileMenu(it), it.name, e.clientX, e.clientY);
                      }}
                    >
                      <button
                        type="button"
                        className="ab-row-main"
                        aria-current={it.key === active ? 'true' : undefined}
                        onClick={() => setActive(it.key)}
                        onDoubleClick={() => void renameFile(it.key)}
                        onKeyDown={(e) => onRowKey(e, it)}
                        title={`${it.name}${it.dirty ? ' (unsaved)' : ''}${remote && it.sync !== 'unknown' ? `. ${SYNC_TEXT[it.sync]}` : ''}`}
                      >
                        <AbIcon name={tab === 'path' ? 'path' : 'auto'} />
                        <span className="ab-row-name">{it.name}</span>
                        {it.dirty && (
                          <span className="ab-sh-unsaved" title="Unsaved">
                            <span className="ab-dot" aria-hidden />
                            <span className="sr-only">Unsaved</span>
                          </span>
                        )}
                      </button>
                      {diskMark(it.key)}
                      {syncMark(it.sync, it.key)}
                      <button
                        type="button"
                        className="ab-row-more"
                        aria-label={`${it.name} actions`}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          openMenu(fileMenu(it), it.name, r.left, r.bottom + 2);
                        }}
                      >
                        <AbIcon name="more" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}

        {robotOnly.length > 0 && !query && (
          <section className="ab-group ab-group-robot" aria-label={`${tab === 'path' ? 'Paths' : 'Autos'} only on the robot`}>
            <div className="ab-group-title">
              <AbIcon name="robot" />
              Only on the robot
            </div>
            <ul className="ab-list">
              {robotOnly.map((f) => (
                <li key={f.rel} className="ab-row ab-row-remote">
                  <span className="ab-row-main ab-row-static">
                    <AbIcon name={f.kind === 'path' ? 'path' : 'auto'} />
                    <span className="ab-row-name">{f.name}</span>
                  </span>
                  <button type="button" className="btn small ghost" onClick={() => void getFromRobot(f.rel)} title={`Download ${f.name} into this project`}>
                    <AbIcon name="download" />
                    Get
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tabErrors.length > 0 && (
          <section className="ab-group ab-group-errors" aria-label="Files that could not be read">
            <div className="ab-group-title">
              <AbIcon name="warn" />
              Could not be read
            </div>
            <ul className="ab-list">
              {tabErrors.map((e) => (
                <li key={e.path} className="ab-row ab-row-error">
                  <div className="ab-row-main ab-row-static">
                    <span className="ab-row-name">{e.path.replace(/^.*\//, '')}</span>
                    <span className="ab-row-error-text">{e.error}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {menu.at && <PopupMenu x={menu.at.x} y={menu.at.y} items={menuItems} onClose={menu.close} label={menuLabel} minWidth={220} />}
    </nav>
  );
}

