// Tunables: edit the robot's constants live, save them on the robot, and write them back into the Java code.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FieldDoc } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { useNav } from '../lib/nav';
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
import '../styles/tunables.css';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function replayClass(el: Element | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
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
    <div className={`tn-row ${isWide ? 'wide' : ''} ${field.readOnly ? 'ro' : ''}`} data-tid={field.id}>
      <span
        className={`tn-mod ${field.modified ? 'on' : ''}`}
        title={field.modified ? 'Modified: differs from the value compiled into the code' : 'Same as the compiled default'}
      />
      <div className="tn-name-cell">
        <div className="tn-name-line">
          <span className="tn-name mono truncate" title={field.id}>
            {field.name}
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
        {field.readOnly && (
          <div className="tn-ro-reason" title={field.readOnlyReason}>
            Read-only{field.readOnlyReason ? `: ${field.readOnlyReason}` : ''}
          </div>
        )}
      </div>
      <div className="tn-edit-cell">
        <TunableEditor field={field} />
      </div>
      <div className="tn-default mono truncate" title={`Compiled default: ${defaultText}`}>
        <span className="tn-default-label">default</span> {defaultText}
      </div>
      <div className="tn-actions">
        {field.saved && (
          <span className="badge ok" title="An override is saved on the robot and applied every time the robot starts.">
            saved
          </span>
        )}
        <button
          className={`btn small ghost ${busy ? 'busy' : ''}`}
          disabled={!canRevert || busy}
          onClick={revert}
          title="Back to the compiled default (also forgets the value saved on the robot)"
        >
          ↺ Revert
        </button>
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
  const modified = fields.filter((f) => f.modified).length;
  const parts = group.name.split('.');
  const last = parts.pop();
  return (
    <section className="tn-group" data-group={group.name}>
      <button className="tn-group-head" onClick={() => onToggle(group.name)} aria-expanded={!collapsed} title={group.className}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`}>▸</span>
        <span className="truncate">
          {parts.length > 0 && <span className="muted">{parts.join('.')}.</span>}
          <strong>{last}</strong>
        </span>
        <span className="tn-group-count muted">{plural(fields.length, 'field')}</span>
        {modified > 0 && <span className="badge info">{modified} modified</span>}
      </button>
      {!collapsed && (
        <div className="tn-group-body stagger">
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
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  return (
    <nav className="tn-tree panel" aria-label="Tunable groups">
      <button className={`tn-tree-item ${selection == null ? 'active' : ''}`} onClick={() => onSelect(null)}>
        <span className="tn-caret-space" />
        <span className="truncate">All groups</span>
        <span className="tn-tree-count">{total}</span>
        {modified > 0 && <span className="tn-mod on" title={`${modified} modified`} />}
      </button>
      {items.map((n) => (
        <button
          key={n.key}
          className={`tn-tree-item ${selection === n.key ? 'active' : ''}`}
          style={{ paddingLeft: 8 + n.depth * 14 }}
          onClick={() => onSelect(n.key)}
          title={n.key}
        >
          {n.children.length ? (
            <span
              className={`tn-caret ${collapsed.has(n.key) ? '' : 'open'}`}
              onClick={(e) => {
                e.stopPropagation();
                toggle(n.key);
              }}
              role="button"
              aria-label={collapsed.has(n.key) ? 'Expand' : 'Collapse'}
            >
              ▸
            </span>
          ) : (
            <span className="tn-caret-space" />
          )}
          <span className="truncate">{n.label}</span>
          <span className="tn-tree-count">{n.total}</span>
          {n.modified > 0 && <span className="tn-mod on" title={`${n.modified} modified`} />}
        </button>
      ))}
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
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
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
      <div className="col" style={{ gap: 2, minWidth: 0 }}>
        <h1>Tunables</h1>
        <div className="page-sub">Edit constants live, save them on the robot, and write them back into your code.</div>
      </div>
      <div className="toolbar">
        <button
          className={`btn go ${busy === 'save' ? 'busy' : ''}`}
          disabled={!connected || !modifiedFields.length || busy != null}
          onClick={saveToRobot}
          title="Save the modified values on the robot (/sdcard/FIRST/kinetic/tunables.json); they are applied at every robot start"
        >
          Save to robot{modifiedFields.length ? ` (${modifiedFields.length})` : ''}
        </button>
        <button
          className={`btn ${busy === 'revert' ? 'busy' : ''}`}
          disabled={!connected || busy != null || !allFields.some((f) => f.modified || f.saved)}
          onClick={revertAll}
          title="Every field back to its compiled default; forgets the values saved on the robot"
        >
          ↺ Revert all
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
          Write to code…
        </button>
      </div>
    </div>
  );

  if (!groups.length) {
    return (
      <div className="tn-page page-anim">
        {header}
        <div className="panel empty tn-empty">
          {status !== 'connected' ? (
            <>
              <h3>Not connected to the robot</h3>
              <p className="muted">Connect from the bar above (robot Wi-Fi: 192.168.43.1, simulator: localhost) to see and edit its tunables.</p>
            </>
          ) : (
            <>
              <h3>This robot has no tunables</h3>
              <p className="muted">
                {hasTunablesFeature === false
                  ? 'The robot code was built without tunables support.'
                  : 'The robot code does not publish any tunable constants yet. See Help to learn how to make a constants class tunable.'}
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="tn-page page-anim">
      {header}

      {!connected && (
        <div className="tn-banner warn slide-down">
          Not connected: these are the values from the last connection. Editing is turned off until the robot is back.
        </div>
      )}

      <div className="tn-filterbar">
        <input
          ref={searchRef}
          className="input tn-search"
          placeholder="Search name, group, or doc  (Ctrl+F)"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearch('');
          }}
          aria-label="Search tunables"
        />
        <div className="row tn-filters">
          <button
            className={`tn-filter ${filters.modified ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, modified: !f.modified }))}
            aria-pressed={filters.modified}
          >
            <span className="tn-mod on" /> Modified <span className="tn-filter-n">{modifiedFields.length}</span>
          </button>
          <button
            className={`tn-filter ${filters.saved ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, saved: !f.saved }))}
            aria-pressed={filters.saved}
          >
            Saved on robot <span className="tn-filter-n">{savedCount}</span>
          </button>
          <button
            className={`tn-filter ${filters.readOnly ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, readOnly: !f.readOnly }))}
            aria-pressed={filters.readOnly}
          >
            Read-only <span className="tn-filter-n">{roCount}</span>
          </button>
          {filtering && (
            <button
              className="btn small ghost"
              onClick={() => {
                setSearch('');
                setFilters({ modified: false, saved: false, readOnly: false });
              }}
            >
              Clear
            </button>
          )}
        </div>
        <div className="spacer" />
        <span className="hint">
          {filtering || selection ? `${visibleCount} of ${allFields.length}` : plural(allFields.length, 'field')}
        </span>
        {isElectron && (
          <span className="hint tn-project truncate" title={projectDir || 'No project folder chosen'}>
            Project:{' '}
            <button className="tn-link" onClick={() => void chooseProjectDir(projectDir)}>
              {projectDir ? projectDir.split(/[\\/]/).filter(Boolean).pop() : 'choose…'}
            </button>
          </span>
        )}
      </div>

      <div className="tn-body">
        <TreeView tree={tree} selection={selection} onSelect={setSelection} total={allFields.length} modified={modifiedFields.length} />
        <div className="tn-list panel" ref={listRef}>
          {visible.length === 0 ? (
            <div className="empty">
              No tunables match{terms.length ? ` "${search}"` : ''}
              {filters.modified || filters.saved || filters.readOnly ? ' with these filters' : ''}.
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
