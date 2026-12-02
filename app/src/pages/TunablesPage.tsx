// Tunables: edit the robot's constants live, save them on the robot, and write them back into the Java code.
// Layout: page header with the actions (always visible; only the list scrolls), a filter bar, the group tree on the
// left, and the fields grouped in rounded rows on the right.  Each row states its status with an icon and a word
// (Modified, Saved, Read-only), never with color alone.  @KineticTunable metadata adds a label (the Java name below
// it), a description, units and range chips, and "Locked while running"; Snapshot shows the robot's paste-ready list
// of tuned values; live Kinetic.pidf gains get their own group at the top.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { FieldDoc } from '@shared/ipc';
import type { TopicInfo, TunableField, TunableGroup } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { openDoc, SETUP_DOC, useNav } from '../lib/nav';
import {
  TopicNumberEditor,
  TunableEditor,
  formatTunableValue,
  useLiveTuningLocked,
  useTunableLock,
} from '../components/tunables/TunableEditor';
import {
  LOCK_REASON,
  liveGainTopics,
  rangeIgnored,
  rangeText,
  tunableSnapshot,
  tunableTitle,
  unitsOf,
} from '../components/tunables/tunableMeta';
import { askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { chooseProjectDir, useProjectDir } from '../lib/appSettings';
import { WriteToCodeModal, type WriteToCodeState } from './tunables/WriteToCodeModal';
import { SnapshotModal } from './tunables/SnapshotModal';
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
} from './tunables/tree';
import { scrollBehavior } from '../lib/a11y';
import { NotConnected } from '../components/notConnected';
import { PRODUCT } from '@shared/names';
import { plural } from '../lib/text';
import { restartAnimation } from '../lib/dom';
import '../components/tunables/tunables.css';
import { LINE_ICONS, LineIcon, type LineIconProps } from '../components/LineIcon';

/** Heading id of "Recommended: make your constants tunable" in docs/robot-setup.md. */
const TUNABLES_DOC_HASH = 'recommended-make-your-constants-tunable';

// ------------------------------------------------------------------------------------------------ icons

const IC = LINE_ICONS;
const Icon = ({ size = 14, ...p }: LineIconProps) => <LineIcon className="tn-ic" size={size} {...p} />;

/**
 * A Java identifier with line-break chances after "_" and "." and between camelCase words, so a long name
 * (CRUISE_SPEED_IN_PER_SEC, RobotConstants) wraps at a word boundary in a narrow column instead of being cut.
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
  const lockReason = useTunableLock(field);
  const isWide = /\[\]\[\]$/.test(field.type) || (/\[\]$/.test(field.type) && Array.isArray(field.value) && field.value.length > 4);
  const canRevert = connected && !field.readOnly && !lockReason && (field.modified || field.saved);
  const title = tunableTitle(field);
  const hasLabel = title !== field.name;
  // The declared description first; the Javadoc from the project sources only when the robot code has none.
  const description = typeof field.description === 'string' ? field.description.trim() : '';
  const help = description || doc?.doc || '';
  const helpTitle = description ? description : doc?.doc ? `${doc.doc}\n\n${doc.file}:${doc.line}` : '';
  const units = unitsOf(field);
  const range = rangeText(field, !units);
  const ignored = rangeIgnored(field);
  const hasChips = !!units || !!range || field.whileRunning === false || ignored;

  const revert = async () => {
    setBusy(true);
    try {
      const r = await useRobot.getState().tuneRevert([field.id]);
      if (r.ok) notify(`${title} is back to its default.`, 'ok');
      else notify(`Could not revert ${title}: ${r.error ?? 'the robot refused.'}`, 'err');
    } catch (e) {
      notifyError(`Could not revert ${title}`, e);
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
          <span className={`tn-name ${hasLabel ? 'tn-label' : 'mono'}`} title={field.id}>
            {hasLabel ? title : softBreaks(field.name)}
          </span>
          <span className="chip tn-type">{field.type}</span>
          {doc?.marker && (
            <span className={`badge ${markerClass(doc.marker)} tn-marker`} title={markerHint(doc.marker)}>
              {doc.marker.toUpperCase()}
            </span>
          )}
        </div>
        {hasLabel && (
          <div className="tn-java mono" title={field.id}>
            {softBreaks(field.name)}
          </div>
        )}
        {help && (
          <div className="tn-doc" title={helpTitle}>
            {help}
          </div>
        )}
        {hasChips && (
          <div className="tn-meta-chips">
            {units && (
              <span className="chip tn-meta-chip" title="Units">
                {units}
              </span>
            )}
            {range && (
              <span className="chip tn-meta-chip" title="Range the robot enforces">
                {range}
              </span>
            )}
            {field.whileRunning === false && (
              <span className="badge off tn-meta-badge" title="The robot refuses a change to this value while an OpMode is running.">
                <Icon d={IC.lock} size={12} /> Locked while running
              </span>
            )}
            {ignored && (
              <span className="tn-meta-muted" title="The declared range is not valid, so the robot does not enforce it. The robot log says why.">
                Range ignored (see the robot log)
              </span>
            )}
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
        {!field.readOnly && lockReason === LOCK_REASON.running && (
          <div className="tn-lock-note">
            <Icon d={IC.lock} size={12} /> {lockReason}
          </div>
        )}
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
            title={lockReason ? `${lockReason}.` : 'Back to the compiled default (also forgets the value saved on the robot)'}
            aria-label={`Revert ${title}`}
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
  // The declared label replaces the class path; the class name stays in the tooltip.
  const label = typeof group.label === 'string' ? group.label.trim() : '';
  const description = typeof group.description === 'string' ? group.description.trim() : '';
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group={group.name}>
      <button className="tn-group-head" onClick={() => onToggle(group.name)} aria-expanded={!collapsed} title={group.className}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          {label ? (
            <strong>{label}</strong>
          ) : (
            <>
              {parts.length > 0 && <span className="tn-group-path">{parts.join('.')}.</span>}
              <strong>{last}</strong>
            </>
          )}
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
          {description && <p className="tn-group-desc">{description}</p>}
          {fields.map((f) => (
            <TunableRow key={f.id} field={f} doc={lookupDoc(docs, f)} connected={connected} />
          ))}
        </div>
      )}
    </section>
  );
});

// ------------------------------------------------------------------------------------------------ live gains

/** Gain name for a live gain topic: its meta.gain (kP, kI, kD, kF), else the last segment of the topic name. */
function gainName(t: TopicInfo): string {
  const g = t.meta?.gain;
  return typeof g === 'string' && g ? g : (t.name.split('/').pop() ?? t.name);
}

/**
 * "Live gains from robot code" (Kinetic.pidf(...) topics): number boxes that send a set command each.  The robot does
 * not save them; the starting value lives in the robot code.
 */
const LiveGainsSection = memo(function LiveGainsSection({ topics }: { topics: TopicInfo[] }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group="live-gains">
      <button className="tn-group-head" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          <strong>Live gains from robot code</strong>
        </span>
        <span className="tn-group-meta">
          <span className="tn-group-count">{plural(topics.length, 'gain')}</span>
        </span>
      </button>
      {!collapsed && (
        <div className="tn-group-body">
          <p className="tn-group-desc">Not saved on the robot: set the starting value in Kinetic.pidf(...).</p>
          {topics.map((t) => {
            const group = (typeof t.meta?.group === 'string' && t.meta.group) || t.name.split('/')[0];
            const label = `${group} ${gainName(t)}`;
            const m = t.meta ?? {};
            const range = rangeText({ name: t.name, type: 'double', declared: true, min: m.min, max: m.max, step: m.step, units: m.units });
            return (
              <div className="tn-row" key={t.name} data-topic={t.name}>
                <div className="tn-name-cell">
                  <div className="tn-name-line">
                    <span className="tn-name tn-label" title={t.name}>
                      {label}
                    </span>
                    <span className="chip tn-type">{t.type}</span>
                  </div>
                  <div className="tn-java mono" title={t.name}>
                    {softBreaks(t.name)}
                  </div>
                  {range && (
                    <div className="tn-meta-chips">
                      <span className="chip tn-meta-chip" title="Range from the robot code">
                        {range}
                      </span>
                    </div>
                  )}
                </div>
                <div className="tn-edit-cell">
                  <TopicNumberEditor topic={t} label={label} />
                </div>
                <div className="tn-status-cell" />
                <div className="tn-actions" />
              </div>
            );
          })}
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
  const topics = useRobot((s) => s.topics);
  const liveLocked = useLiveTuningLocked();
  const navParams = useNav((s) => s.params);
  const connected = status === 'connected';
  const [projectDir] = useProjectDir();

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<FieldFilters>({ modified: false, saved: false, readOnly: false });
  const [selection, setSelection] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<'save' | 'revert' | 'write' | null>(null);
  const [diff, setDiff] = useState<WriteToCodeState | null>(null);
  const [snapOpen, setSnapOpen] = useState(false);
  const [docs, setDocs] = useState<Map<string, FieldDoc>>(() => new Map());
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allFields = useMemo(() => groups.flatMap((g) => g.fields), [groups]);
  const tree = useMemo(() => buildTree(groups), [groups]);
  const modifiedFields = useMemo(() => allFields.filter((f) => f.modified && !f.readOnly), [allFields]);
  const savedCount = useMemo(() => allFields.filter((f) => f.saved).length, [allFields]);
  const roCount = useMemo(() => allFields.filter((f) => f.readOnly).length, [allFields]);
  const gainTopics = useMemo(() => liveGainTopics(topics), [topics]);
  // The robot's snapshot text and overrides count (tunablesInfo) arrive only with a full tunables list, so after a
  // live change they are stale.  The same text in the same format is rebuilt from the current fields instead.
  // The count matches the snapshot's lines: every field that differs from the code, read-only ones included.
  const snapshot = useMemo(() => tunableSnapshot(groups), [groups]);
  const overrides = useMemo(() => allFields.filter((f) => f.modified).length, [allFields]);
  // When nothing differs any more (a revert), the snapshot closes and does not pop up again on the next change.
  useEffect(() => {
    if (!snapshot) setSnapOpen(false);
  }, [snapshot]);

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
        restartAnimation(el, 'tn-focus');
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
          className="btn"
          disabled={!snapshot}
          onClick={() => setSnapOpen(true)}
          title={
            snapshot
              ? 'The values on the robot that differ from your code, ready to paste into it'
              : 'Nothing to list: every value on the robot equals your code'
          }
        >
          <Icon d={IC.list} size={15} /> Snapshot…
          {overrides > 0 && <span className="tn-btn-count">{overrides}</span>}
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
      {connected && liveLocked && (
        <div className="tn-banner warn" role="status">
          <Icon d={IC.lock} size={16} />
          <span>{LOCK_REASON.liveTuning}: the values show here, but the robot refuses changes until its code unlocks them.</span>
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
            <>
              {gainTopics.length > 0 && !filtering && selection == null && <LiveGainsSection topics={gainTopics} />}
              {visible.map(({ group, fields }) => (
                <GroupSection
                  key={group.name}
                  group={group}
                  fields={fields}
                  collapsed={collapsedGroups.has(group.name) && !filtering}
                  onToggle={toggleGroup}
                  docs={docs}
                  connected={connected}
                />
              ))}
            </>
          )}
        </div>
      </div>

      {diff && <WriteToCodeModal state={diff} onClose={() => setDiff(null)} onChangeFolder={() => void changeFolder()} />}
      {snapOpen && snapshot && (
        <SnapshotModal snapshot={snapshot} overrides={overrides} onClose={() => setSnapOpen(false)} onWriteToCode={() => void previewWrite()} />
      )}
    </div>
  );
}
