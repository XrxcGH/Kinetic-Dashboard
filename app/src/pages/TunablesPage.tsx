// Tunables: edit the robot's constants live, save them on the robot, and write them back into the Java code.
// Layout: page header with the three actions (always visible; only the list scrolls), a filter bar, the group tree
// on the left, and the fields grouped in rounded rows on the right.  Each row states its status with an icon and a
// word (Modified, Saved, Read-only), never with color alone.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { FieldDoc } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { navigate, useNav } from '../lib/nav';
import { TunableEditor, formatTunableValue } from '../components/TunableEditor';
import { askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { chooseProjectDir, useProjectDir } from '../components/appSettings';
import { WriteToCodeModal, type WriteToCodeState } from '../components/tunables/WriteToCodeModal';
import {
  buildTree,
  fieldMatches,
  flattenTree,
  groupInSelection,
  indexDocs,
  lookupDoc,
  markerClass,
  markerHint,
  type FieldFilters,
  type TreeNode,
} from '../components/tunables/tree';
import { scrollBehavior } from '../dashboard/a11y';
import { NotConnected, openDoc, SETUP_DOC } from '../code/notConnected';
import { PRODUCT } from '../code/names';
import '../styles/tunables.css';

/** Heading id of "Recommended: make your constants tunable" in docs/robot-setup.md. */
const TUNABLES_DOC_HASH = 'recommended-make-your-constants-tunable';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function replayClass(el: Element | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

// ------------------------------------------------------------------------------------------------ icons

const IC = {
  pencil: 'M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5zM14.5 6l3.5 3.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z',
  revert: 'M4 9h10a5.5 5.5 0 0 1 0 11H8M4 9l4-4M4 9l4 4',
  upload: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  code: 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20.5 20.5L16 16',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  plug: 'M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4',
  sliders: 'M5 4v6M5 14v6M12 4v2M12 10v10M19 4v9M19 17v3M3 12h4M10 8h4M17 15h4',
  warn: 'M12 4L2.5 20h19zM12 10v4.5M12 17.5h.01',
  chevron: 'M9 6l6 6-6 6',
  layers: 'M12 4l9 4.5-9 4.5-9-4.5zM3 13l9 4.5 9-4.5',
};

function Icon({ d, size = 14 }: { d: string; size?: number }) {
  return (
    <svg
      className="tn-ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * A Java identifier with line-break chances after "_" and "." and between camelCase words, so a long name
 * (CRUISE_SPEED_IN_PER_SEC, BioBuzzConstants) wraps at a word boundary in a narrow column instead of being cut.
 */
function softBreaks(text: string) {
  // After "_", after a "." that starts a name (not inside a number like 0.85), and before a camelCase capital.
  const parts = text.split(/(?<=_)|(?<=\.)(?=[A-Za-z])|(?<=[a-z0-9])(?=[A-Z])/);
  if (parts.length < 2) return text;
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 && <wbr />}
      {p}
    </span>
  ));
}

// ------------------------------------------------------------------------------------------------ row

const TunableRow = memo(function TunableRow({ field, doc, connected }: { field: TunableField; doc?: FieldDoc; connected: boolean }) {
  const [busy, setBusy] = useState(false);
  const isWide = /\[\]\[\]$/.test(field.type) || (/\[\]$/.test(field.type) && Array.isArray(field.value) && field.value.length > 4);
  const canRevert = connected && !field.readOnly && (field.modified || field.saved);

  const revert = async () => {
    setBusy(true);
    try {
      const r = await useRobot.getState().tuneRevert([field.id]);
      if (r.ok) notify(`${field.name} is back to its default.`, 'ok');
      else notify(`Could not revert ${field.name}: ${r.error ?? 'the robot refused.'}`, 'err');
    } catch (e) {
      notifyError(`Could not revert ${field.name}`, e);
    } finally {
      setBusy(false);
    }
  };

  const defaultText = formatTunableValue(field.defaultValue);
  return (
    <div
      className={`tn-row ${isWide ? 'wide' : ''} ${field.readOnly ? 'ro' : ''} ${field.modified && !field.readOnly ? 'modified' : ''}`}
      data-tid={field.id}
    >
      <div className="tn-name-cell">
        <div className="tn-name-line">
          <span className="tn-name mono" title={field.id}>
            {softBreaks(field.name)}
          </span>
          <span className="chip tn-type">{field.type}</span>
          {doc?.marker && (
            <span className={`badge ${markerClass(doc.marker)} tn-marker`} title={markerHint(doc.marker)}>
              {doc.marker.toUpperCase()}
            </span>
          )}
        </div>
        {doc?.doc && (
          <div className="tn-doc" title={`${doc.doc}\n\n${doc.file}:${doc.line}`}>
            {doc.doc}
          </div>
        )}
        {field.readOnly && field.readOnlyReason && (
          <div className="tn-ro-reason" title={field.readOnlyReason}>
            {field.readOnlyReason}
          </div>
        )}
      </div>
      <div className="tn-edit-cell">
        <TunableEditor field={field} />
      </div>
      <div className="tn-status-cell">
        <div className="tn-default mono" title={`Compiled default: ${defaultText}`}>
          <span className="tn-default-label">Default</span> {softBreaks(defaultText)}
        </div>
        <div className="tn-states">
          {field.readOnly ? (
            <span className="badge off tn-state" title={field.readOnlyReason || 'This field cannot be tuned live.'}>
              <Icon d={IC.lock} size={12} /> Read-only
            </span>
          ) : (
            field.modified && (
              <span className="badge info tn-state" title="Differs from the value compiled into the code">
                <Icon d={IC.pencil} size={12} /> Modified
              </span>
            )
          )}
          {field.saved && (
            <span className="badge ok tn-state" title="An override is saved on the robot and applied every time the robot starts.">
              <Icon d={IC.check} size={12} /> Saved
            </span>
          )}
        </div>
      </div>
      <div className="tn-actions">
        {!field.readOnly && (
          <button
            className={`btn small ghost tn-revert ${busy ? 'busy' : ''}`}
            disabled={!canRevert || busy}
            onClick={revert}
            title="Back to the compiled default (also forgets the value saved on the robot)"
            aria-label={`Revert ${field.name}`}
          >
            {!busy && <Icon d={IC.revert} size={13} />} Revert
          </button>
        )}
      </div>
    </div>
  );
});

// ------------------------------------------------------------------------------------------------ group section

const GroupSection = memo(function GroupSection({
  group,
  fields,
  collapsed,
  onToggle,
  docs,
  connected,
}: {
  group: TunableGroup;
  fields: TunableField[];
  collapsed: boolean;
  onToggle(name: string): void;
  docs: Map<string, FieldDoc>;
  connected: boolean;
}) {
  const modified = fields.filter((f) => f.modified && !f.readOnly).length;
  const saved = fields.filter((f) => f.saved).length;
  const parts = group.name.split('.');
  const last = parts.pop();
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group={group.name}>
      <button className="tn-group-head" onClick={() => onToggle(group.name)} aria-expanded={!collapsed} title={group.className}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          {parts.length > 0 && <span className="tn-group-path">{parts.join('.')}.</span>}
          <strong>{last}</strong>
        </span>
        <span className="tn-group-meta">
          {modified > 0 && (
            <span className="badge info">
              <Icon d={IC.pencil} size={12} /> {modified} modified
            </span>
          )}
          {saved > 0 && (
            <span className="badge ok">
              <Icon d={IC.check} size={12} /> {saved} saved
            </span>
          )}
          <span className="tn-group-count">{plural(fields.length, 'field')}</span>
        </span>
      </button>
      {!collapsed && (
        <div className="tn-group-body">
          {fields.map((f) => (
            <TunableRow key={f.id} field={f} doc={lookupDoc(docs, f)} connected={connected} />
          ))}
        </div>
      )}
    </section>
  );
});

// ------------------------------------------------------------------------------------------------ tree

function TreeView({
  tree,
  selection,
  onSelect,
  total,
  modified,
}: {
  tree: TreeNode[];
  selection: string | null;
  onSelect(key: string | null): void;
  total: number;
  modified: number;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const items = flattenTree(tree, collapsed);
  const setOpen = (key: string, open: boolean) =>
    setCollapsed((s) => {
      if (s.has(key) === !open) return s;
      const n = new Set(s);
      if (open) n.delete(key);
      else n.add(key);
      return n;
    });

  // Arrow keys: up / down move between rows, right expands, left collapses.
  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, node: TreeNode | null) => {
    const rows = Array.from(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.tn-tree-item') ?? []);
    const i = rows.indexOf(e.currentTarget);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      rows[e.key === 'Home' ? 0 : rows.length - 1]?.focus();
    } else if (node?.children.length && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      setOpen(node.key, e.key === 'ArrowRight');
    }
  };

  return (
    <nav className="tn-tree panel" aria-label="Tunable groups">
      <div className="tn-tree-title label">Groups</div>
      <button className={`tn-tree-item root ${selection == null ? 'active' : ''}`} aria-current={selection == null ? 'true' : undefined} onClick={() => onSelect(null)} onKeyDown={(e) => onKey(e, null)}>
        <span className="tn-tree-lead" aria-hidden="true">
          <Icon d={IC.layers} size={14} />
        </span>
        <span className="tn-tree-label">All groups</span>
        {modified > 0 && (
          <span className="tn-tree-mod" title={`${modified} modified`}>
            <Icon d={IC.pencil} size={11} />
            {modified}
            <span className="sr-only"> modified</span>
          </span>
        )}
        <span className="tn-tree-count">{total}</span>
      </button>
      {items.map((n) => {
        const open = !collapsed.has(n.key);
        return (
          <button
            key={n.key}
            className={`tn-tree-item ${selection === n.key ? 'active' : ''}`}
            style={{ paddingLeft: 8 + n.depth * 16 }}
            aria-current={selection === n.key ? 'true' : undefined}
            aria-expanded={n.children.length ? open : undefined}
            onClick={() => onSelect(n.key)}
            onKeyDown={(e) => onKey(e, n)}
            title={n.key}
          >
            {n.children.length ? (
              <span
                className={`tn-caret tn-tree-lead ${open ? 'open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(n.key, !open);
                }}
                title={open ? 'Collapse' : 'Expand'}
                aria-hidden="true"
              >
                <Icon d={IC.chevron} size={13} />
              </span>
            ) : (
              <span className="tn-tree-lead tn-tree-leaf" aria-hidden="true" />
            )}
            <span className="tn-tree-label">{softBreaks(n.label)}</span>
            {n.modified > 0 && (
              <span className="tn-tree-mod" title={`${n.modified} modified`}>
                <Icon d={IC.pencil} size={11} />
                {n.modified}
                <span className="sr-only"> modified</span>
              </span>
            )}
            <span className="tn-tree-count">{n.total}</span>
          </button>
        );
      })}
    </nav>
  );
}

// ------------------------------------------------------------------------------------------------ page

export default function TunablesPage() {
  const groups = useRobot((s) => s.tunables);
  const status = useRobot((s) => s.status);
  const hasTunablesFeature = useRobot((s) => s.hello?.features.tunables);
  const navParams = useNav((s) => s.params);
  const connected = status === 'connected';
  const [projectDir] = useProjectDir();

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<FieldFilters>({ modified: false, saved: false, readOnly: false });
  const [selection, setSelection] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<'save' | 'revert' | 'write' | null>(null);
  const [diff, setDiff] = useState<WriteToCodeState | null>(null);
  const [docs, setDocs] = useState<Map<string, FieldDoc>>(() => new Map());
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allFields = useMemo(() => groups.flatMap((g) => g.fields), [groups]);
  const tree = useMemo(() => buildTree(groups), [groups]);
  const modifiedFields = useMemo(() => allFields.filter((f) => f.modified && !f.readOnly), [allFields]);
  const savedCount = useMemo(() => allFields.filter((f) => f.saved).length, [allFields]);
  const roCount = useMemo(() => allFields.filter((f) => f.readOnly).length, [allFields]);

  // Field Javadoc + markers from the project sources (desktop app with a project folder only; silent otherwise).
  const classKey = useMemo(() => Array.from(new Set(groups.map((g) => g.className))).sort().join('|'), [groups]);
  useEffect(() => {
    if (!isElectron || !projectDir || !classKey) return;
    let alive = true;
    native.source
      .fieldDocs(projectDir, classKey.split('|'))
      .then((d) => alive && setDocs(indexDocs(Array.isArray(d) ? d : [])))
      .catch(() => alive && setDocs(new Map()));
    return () => {
      alive = false;
    };
  }, [projectDir, classKey]);

  // Ctrl+F focuses the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // navigate('tunables', { focus: id }) scrolls to that field and flashes it.
  const handledFocus = useRef<unknown>(null);
  useEffect(() => {
    const focus = navParams?.focus;
    if (typeof focus !== 'string' || handledFocus.current === navParams) return;
    const field = allFields.find((f) => f.id === focus);
    if (!field) return;
    handledFocus.current = navParams;
    setSearch('');
    setFilters({ modified: false, saved: false, readOnly: false });
    setSelection(null);
    setCollapsedGroups((s) => {
      if (!s.has(field.group)) return s;
      const n = new Set(s);
      n.delete(field.group);
      return n;
    });
    window.setTimeout(() => {
      const el = listRef.current?.querySelector(`[data-tid="${CSS.escape(focus)}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        replayClass(el, 'tn-focus');
      }
    }, 80);
  }, [navParams, allFields]);

  const terms = useMemo(
    () =>
      search
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [search],
  );

  const visible = useMemo(() => {
    const out: { group: TunableGroup; fields: TunableField[] }[] = [];
    const sorted = groups.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const g of sorted) {
      if (!groupInSelection(g.name, selection)) continue;
      const fields = g.fields.filter((f) => fieldMatches(f, terms, filters, lookupDoc(docs, f)));
      if (fields.length) out.push({ group: g, fields });
    }
    return out;
  }, [groups, selection, terms, filters, docs]);
  const visibleCount = visible.reduce((n, v) => n + v.fields.length, 0);
  const filtering = terms.length > 0 || filters.modified || filters.saved || filters.readOnly;

  const toggleGroup = useCallback(
    (name: string) =>
      setCollapsedGroups((s) => {
        const n = new Set(s);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        return n;
      }),
    [],
  );

  const clearFilters = () => {
    setSearch('');
    setFilters({ modified: false, saved: false, readOnly: false });
  };

  // ---------------------------------------------------------------------------------------------- actions

  const saveToRobot = async () => {
    const ids = modifiedFields.map((f) => f.id);
    if (!ids.length) return;
    setBusy('save');
    try {
      const r = await useRobot.getState().tuneSave(ids);
      if (r.ok) notify(`Saved ${plural(ids.length, 'value')} on the robot. ${ids.length === 1 ? 'It is' : 'They are'} applied every time the robot starts.`, 'ok');
      else notify(`Could not save: ${r.error ?? 'the robot refused.'}`, 'err');
    } catch (e) {
      notifyError('Could not save on the robot', e);
    } finally {
      setBusy(null);
    }
  };

  const revertAll = async () => {
    const n = allFields.filter((f) => f.modified || f.saved).length;
    const ok = await askConfirm({
      title: 'Revert every tunable?',
      message: (
        <>
          All {plural(n, 'changed field')} go back to the values compiled into the code, and every value saved on the robot is forgotten. This
          cannot be undone.
        </>
      ),
      okLabel: 'Revert all',
      danger: true,
    });
    if (!ok) return;
    setBusy('revert');
    try {
      const r = await useRobot.getState().tuneRevert();
      if (r.ok) notify('Every tunable is back to its compiled default.', 'ok');
      else notify(`Could not revert: ${r.error ?? 'the robot refused.'}`, 'err');
    } catch (e) {
      notifyError('Could not revert', e);
    } finally {
      setBusy(null);
    }
  };

  const previewWrite = async (dirOverride?: string) => {
    if (!isElectron) {
      notify('Writing values into your code needs the Kinetic desktop app, because it edits the .java files in your project folder.', 'warn');
      return;
    }
    const changes = modifiedFields.map((f) => ({ className: f.className, field: f.name, type: f.type, value: f.value }));
    if (!changes.length) {
      notify('Nothing to write: every tunable equals the value compiled into the code.', 'info');
      return;
    }
    let dir = dirOverride ?? projectDir;
    if (!dir) {
      notify('Choose your FTC project folder (the one with TeamCode) first.', 'info');
      dir = (await chooseProjectDir()) ?? '';
      if (!dir) return;
    }
    setBusy('write');
    try {
      const edits = await native.source.writeTunables(dir, changes, true);
      setDiff({ dir, changes, edits: Array.isArray(edits) ? edits : [] });
    } catch (e) {
      notifyError('Could not prepare the code changes', e);
    } finally {
      setBusy(null);
    }
  };

  const changeFolder = async () => {
    const dir = await chooseProjectDir(diff?.dir || projectDir);
    if (!dir) return;
    setDiff(null);
    await previewWrite(dir);
  };

  // ---------------------------------------------------------------------------------------------- render

  const header = (
    <div className="page-header tn-header">
      <h1>Tunables</h1>
      <span className="page-sub">Edit constants live, save them on the robot, and write them back into your code.</span>
      <div className="toolbar tn-header-actions">
        <button
          className={`btn ${busy === 'revert' ? 'busy' : ''}`}
          disabled={!connected || busy != null || !allFields.some((f) => f.modified || f.saved)}
          onClick={revertAll}
          title="Every field back to its compiled default; forgets the values saved on the robot"
        >
          {busy !== 'revert' && <Icon d={IC.revert} size={15} />} Revert all
        </button>
        <button
          className={`btn go ${busy === 'save' ? 'busy' : ''}`}
          disabled={!connected || !modifiedFields.length || busy != null}
          onClick={saveToRobot}
          title="Save the modified values on the robot (/sdcard/FIRST/kinetic/tunables.json); they are applied at every robot start"
        >
          {busy !== 'save' && <Icon d={IC.upload} size={15} />} Save to robot
          {modifiedFields.length > 0 && <span className="tn-btn-count">{modifiedFields.length}</span>}
        </button>
        <button
          className={`btn primary ${busy === 'write' ? 'busy' : ''}`}
          disabled={busy != null || (!modifiedFields.length && isElectron)}
          onClick={() => void previewWrite()}
          title={
            isElectron
              ? 'Rewrite the field declarations in your Java code with the current values (preview first)'
              : 'Needs the Kinetic desktop app: it edits the .java files in your project folder'
          }
        >
          {busy !== 'write' && <Icon d={IC.code} size={15} />} Write to code…
        </button>
      </div>
    </div>
  );

  if (!groups.length) {
    const offline = status !== 'connected';
    return (
      <div className="tn-page page-anim">
        {header}
        {offline ? (
          <NotConnected
            className="panel tn-empty"
            iconNode={<Icon d={IC.plug} size={26} />}
            what="its tunables"
            title="Not connected to the robot"
            hint={`Connect from the bar above (robot Wi-Fi: 192.168.43.1, simulator: localhost) to see and edit its tunables. The robot's code needs the ${PRODUCT} robot library.`}
          />
        ) : (
          <div className="panel empty tn-empty">
            <div className="empty-icon">
              <Icon d={IC.sliders} size={26} />
            </div>
            <div className="empty-title">This robot has no tunables</div>
            <div className="empty-hint">
              {hasTunablesFeature === false
                ? 'The robot code was built without tunables support.'
                : `The robot code does not register a constants class yet. Register it once with Kinetic.tunables(Constants.class), and its public static fields become tunable here.`}
            </div>
            <div className="empty-actions">
              <button className="btn primary" onClick={() => void openDoc(SETUP_DOC, TUNABLES_DOC_HASH)}>
                How to make constants tunable
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const projectName = projectDir ? projectDir.split(/[\\/]/).filter(Boolean).pop() : '';

  return (
    <div className="tn-page page-anim">
      {header}

      {!connected && (
        <div className="tn-banner warn" role="status">
          <Icon d={IC.warn} size={16} />
          <span>Not connected: these are the values from the last connection. Editing is turned off until the robot is back.</span>
        </div>
      )}

      <div className="tn-filterbar">
        <div className="tn-search-wrap">
          <Icon d={IC.search} size={15} />
          <input
            ref={searchRef}
            className="input tn-search"
            placeholder="Search name, group, or doc"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearch('');
            }}
            aria-label="Search tunables"
            title="Search name, group, type, or doc (Ctrl+F)"
          />
          <span className="kbd tn-search-kbd" aria-hidden="true">
            Ctrl+F
          </span>
        </div>
        <div className="tn-filters" role="group" aria-label="Filters">
          <button
            className={`tn-filter ${filters.modified ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, modified: !f.modified }))}
            aria-pressed={filters.modified}
          >
            <Icon d={IC.pencil} size={13} /> Modified <span className="tn-filter-n">{modifiedFields.length}</span>
          </button>
          <button
            className={`tn-filter ${filters.saved ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, saved: !f.saved }))}
            aria-pressed={filters.saved}
          >
            <Icon d={IC.check} size={13} /> Saved on robot <span className="tn-filter-n">{savedCount}</span>
          </button>
          <button
            className={`tn-filter ${filters.readOnly ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, readOnly: !f.readOnly }))}
            aria-pressed={filters.readOnly}
          >
            <Icon d={IC.lock} size={13} /> Read-only <span className="tn-filter-n">{roCount}</span>
          </button>
          {filtering && (
            <button className="btn small ghost" onClick={clearFilters}>
              Clear
            </button>
          )}
        </div>
        <div className="spacer" />
        <span className="tn-count" aria-live="polite">
          {filtering || selection ? `${visibleCount} of ${allFields.length} fields` : plural(allFields.length, 'field')}
        </span>
        {isElectron && (
          <button
            className="tn-project"
            onClick={() => void chooseProjectDir(projectDir)}
            title={projectDir ? `Project folder: ${projectDir}\nClick to choose another folder` : 'Choose your FTC project folder (the one with TeamCode)'}
          >
            <Icon d={IC.folder} size={14} />
            <span className="truncate">{projectName || 'Choose project…'}</span>
          </button>
        )}
      </div>

      <div className="tn-body">
        <TreeView tree={tree} selection={selection} onSelect={setSelection} total={allFields.length} modified={modifiedFields.length} />
        <div className="tn-list panel" ref={listRef}>
          {visible.length === 0 ? (
            <div className="empty tn-empty tn-empty-inline">
              <div className="empty-icon">
                <Icon d={IC.search} size={26} />
              </div>
              <div className="empty-title">No tunables match</div>
              <div className="empty-hint">
                Nothing matches{terms.length ? ` “${search.trim()}”` : ''}
                {filters.modified || filters.saved || filters.readOnly ? ' with these filters' : ''}
                {selection ? ` in ${selection}` : ''}.
              </div>
              <div className="empty-actions">
                {filtering && (
                  <button className="btn small" onClick={clearFilters}>
                    Clear the filters
                  </button>
                )}
                {selection && (
                  <button className="btn small" onClick={() => setSelection(null)}>
                    Show all groups
                  </button>
                )}
              </div>
            </div>
          ) : (
            visible.map(({ group, fields }) => (
              <GroupSection
                key={group.name}
                group={group}
                fields={fields}
                collapsed={collapsedGroups.has(group.name) && !filtering}
                onToggle={toggleGroup}
                docs={docs}
                connected={connected}
              />
            ))
          )}
        </div>
      </div>

      {diff && <WriteToCodeModal state={diff} onClose={() => setDiff(null)} onChangeFolder={() => void changeFolder()} />}
    </div>
  );
}
