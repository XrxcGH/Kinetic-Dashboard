// Tunables: try the robot's constants live, keep them on the robot, and write them back into the Java code.
// Layout: page header with the actions (always visible; only the list scrolls), a filter bar, the group tree on the
// left, and the fields grouped in rounded rows on the right.  Each row states its status with an icon and a word
// (Modified, Saved; a lock with "Read-only" for screen readers), never with color alone.  @KineticTunable metadata
// adds a label (the Java name below it), a description, units and range chips, and "Locked while running"; Snapshot
// shows the robot's paste-ready list of tuned values; live Kinetic.pidf gains get their own group at the top.  A field
// names its source in a badge
// (Kinetic, FTC Dashboard @Config, or Panels @Configurable) when the page mixes sources or the field is not from
// Kinetic, and a field FTC Dashboard can change too says so.  Read-only rows show their value as plain text; the group
// header says why once.
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { FieldDoc } from '@shared/ipc';
import { HTTP_ENDPOINTS, type TopicInfo, type TunableField, type TunableGroup } from '@shared/protocol';
import { modifiedGains, useGainStarts } from '../robot/gainStarts';
import { ANY_VALUES, TUNABLES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { robotHttpUrl, useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { openDoc, SETUP_DOC, useNav } from '../lib/nav';
import {
  TopicNumberEditor,
  TunableEditor,
  TunableSourceBadge,
  TunableSourceNote,
  formatTunableValue,
  tunableArrayDepth,
  tunableValuesEqual,
  useLiveTuningLocked,
  useTunableLock,
} from '../components/tunables/TunableEditor';
import {
  LOCK_REASON,
  liveGainTopics,
  rangeIgnored,
  rangeText,
  tunableSnapshot,
  tunableSource,
  tunableTitle,
  unitFromName,
  unitsOf,
} from '../components/tunables/tunableMeta';
import { NUMERIC_TYPES } from '../components/tunables/values';
import { confirmRevertAll, revertableCount, revertField, revertGain } from '../components/tunables/revertAll';
import { notify, notifyError } from '../components/toast';
import { chooseProjectDir, useProjectDir } from '../lib/appSettings';
import { WriteToCodeModal, type WriteToCodeState } from './tunables/WriteToCodeModal';
import { changeKey, selectorProjectWrite, splitByMap, withDerivedNotes, withMapMeta } from './tunables/templateMap';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { useSetupResolution } from '../lib/useSetupResolution';
import { joinPath } from '../lib/paths';
import { loadTemplateProject } from '../lib/templateProject';
import { useTemplateProject } from '../lib/useTemplateProject';
import { SnapshotModal } from './tunables/SnapshotModal';
import {
  buildTree,
  docExcerpt,
  fieldMatches,
  flattenTree,
  groupInSelection,
  indexDocs,
  lookupDoc,
  markerClass,
  markerHint,
  readOnlySummary,
  readOnlyWords,
  shortValueText,
  splitDocMarker,
  type FieldFilters,
  type TreeNode,
} from './tunables/tree';
import type { SearchableField } from '../components/tunables/search';
import { robotFieldDocs } from './tunables/robotDocs';
import { scrollBehavior } from '../lib/a11y';
import { LastValues } from '../components/LastValues';
import { NotConnected } from '../components/notConnected';
import { PRODUCT } from '@shared/names';
import { plural } from '../lib/text';
import { isModKey, shortcutLabel } from '../lib/platform';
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

/** A field's help text: whole when short; a long one shows its start and a More button that opens the rest in place. */
function DocText({ text, note, title }: { text: string; note: string; title: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const excerpt = docExcerpt(text);
  return (
    <div className="tn-doc" title={title}>
      {note && <span className="tn-doc-note">({note}) </span>}
      <span id={id}>{open || !excerpt ? text : excerpt}</span>
      {excerpt && (
        <>
          {' '}
          <button type="button" className="tn-doc-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
            {open ? 'Less' : 'More'}
          </button>
        </>
      )}
    </div>
  );
}

const TunableRow = memo(function TunableRow({
  field,
  doc,
  connected,
  showSource,
  sharedWith,
  groupReason,
}: {
  field: TunableField;
  doc?: FieldDoc;
  connected: boolean;
  /** The page has fields from more than one source, so every row names its source. */
  showSource: boolean;
  /** Title of the earlier row that shows the same doc (a comment shared by several fields), if any. */
  sharedWith?: string;
  /** The read-only reason the group header already states. */
  groupReason: string;
}) {
  const [busy, setBusy] = useState(false);
  const lockReason = useTunableLock(field);
  const isWide = /\[\]\[\]$/.test(field.type) || (/\[\]$/.test(field.type) && Array.isArray(field.value) && field.value.length > 4);
  const canRevert = connected && !field.readOnly && !lockReason && (field.modified || field.saved);
  const title = tunableTitle(field);
  const hasLabel = title !== field.name;
  // The declared description first; the Javadoc from the project sources only when the robot code has none.  The
  // marker badge already says TUNE / FIXED / VERIFY / ADD, so the doc text drops that word.
  const description = typeof field.description === 'string' ? field.description.trim() : '';
  const docText = !description && doc?.doc ? splitDocMarker(doc.doc, doc.marker) : null;
  const help = description || docText?.text || '';
  const helpTitle = description ? description : doc?.doc ? `${doc.doc}\n\n${doc.file}:${doc.line}` : '';
  const units = unitsOf(field);
  const nameUnit = unitFromName(field);
  const ro = !!field.readOnly;
  // The number editor and the read-only value print the units beside the value, so those rows need no units chip.  A
  // unit read from the name shows there too (titled as a guess); only other rows (lists, tables) get it as a chip.
  const unitsShown = NUMERIC_TYPES.has(field.type) || ro;
  // A table whose columns have different units ("in, ticks/s") gets one range for all columns: no unit after it.
  const mixedUnits = tunableArrayDepth(field.type) >= 2 && units.includes(',');
  const rangeWords = rangeText(field, !mixedUnits && (unitsShown || !units));
  const range =
    mixedUnits && rangeWords && !rangeWords.startsWith('Step') ? `Values ${rangeWords.charAt(0).toLowerCase()}${rangeWords.slice(1)}` : rangeWords;
  const ignored = rangeIgnored(field);
  const roReason = typeof field.readOnlyReason === 'string' ? field.readOnlyReason.trim() : '';

  const revert = async () => {
    setBusy(true);
    try {
      await revertField(field);
    } finally {
      setBusy(false);
    }
  };

  const defaultText = formatTunableValue(field.defaultValue);
  const defaultShort = shortValueText(field.defaultValue, field.type);
  const valueText = formatTunableValue(field.value);
  const valueShort = shortValueText(field.value, field.type);
  // A read-only row shows its value once: Default only when the value differs from it.
  const showDefault = !ro || !tunableValuesEqual(field.value, field.defaultValue);
  return (
    <div className={`tn-row ${isWide ? 'wide' : ''} ${ro ? 'ro' : ''} ${field.modified && !ro ? 'modified' : ''}`} data-tid={field.id}>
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
        {help &&
          (sharedWith ? (
            <div className="tn-doc tn-doc-shared" title={helpTitle}>
              Shared note: see <span className="mono">{softBreaks(sharedWith)}</span>
            </div>
          ) : (
            <DocText text={help} note={docText?.note ?? ''} title={helpTitle} />
          ))}
        <div className="tn-meta-chips">
          {(showSource || tunableSource(field) !== 'kinetic') && <TunableSourceBadge field={field} />}
          {units && !unitsShown && (
            <span className="chip tn-meta-chip" title="Units">
              {units}
            </span>
          )}
          {nameUnit && !unitsShown && (
            <span className="chip tn-meta-chip tn-unit-guess" title="Unit read from the name (the robot sends no units)">
              {nameUnit}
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
        <TunableSourceNote field={field} />
        {ro && roReason && roReason !== groupReason && (
          <div className="tn-ro-reason" title={readOnlyWords(roReason)}>
            {readOnlyWords(roReason)}
          </div>
        )}
      </div>
      <div className="tn-edit-cell">
        {ro ? (
          <div className="tn-ro-value">
            <span className="tn-ro-lock" title={roReason || 'This field cannot be tuned live.'}>
              <Icon d={IC.lock} size={12} />
              <span className="sr-only">Read-only{roReason ? ` (${roReason})` : ''}: </span>
            </span>
            <span className="mono" title={valueShort !== valueText ? valueText : undefined}>
              {valueShort}
              {units ? (
                <span className="tn-ro-units"> {units}</span>
              ) : (
                nameUnit && (
                  <span className="tn-ro-units" title="Unit read from the name (the robot sends no units)">
                    {' '}
                    {nameUnit}
                  </span>
                )
              )}
            </span>
          </div>
        ) : (
          <TunableEditor field={field} unitHint={nameUnit} />
        )}
        {!ro && lockReason === LOCK_REASON.running && (
          <div className="tn-lock-note">
            <Icon d={IC.lock} size={12} /> {lockReason}
          </div>
        )}
      </div>
      <div className="tn-status-cell">
        {showDefault && (
          <div className="tn-default mono" title={`Compiled default: ${defaultText}`}>
            <span className="tn-default-label">Default</span> <span className="tn-default-value">{softBreaks(defaultShort)}</span>
          </div>
        )}
        <div className="tn-states">
          {field.modified && !ro && (
            <span className="badge info tn-state" title="Differs from the value compiled into the code">
              <Icon d={IC.pencil} size={12} /> Modified
            </span>
          )}
          {field.saved && (
            <span className="badge ok tn-state" title="An override is saved on the robot and applied every time the robot starts.">
              <Icon d={IC.check} size={12} /> Saved
            </span>
          )}
        </div>
      </div>
      <div className="tn-actions">
        {!ro && (
          // Icon only, and hidden (its track kept, so rows stay aligned) while there is nothing to revert.
          <button
            className={`btn small ghost icon tn-revert ${field.modified || field.saved ? '' : 'idle'} ${busy ? 'busy' : ''}`}
            disabled={!canRevert || busy}
            onClick={revert}
            title={lockReason ? `${lockReason}.` : 'Revert: back to the compiled default (also forgets the value saved on the robot)'}
            aria-label={`Revert ${title}`}
          >
            {!busy && <Icon d={IC.revert} size={14} />}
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
  showSource,
}: {
  group: TunableGroup;
  fields: TunableField[];
  collapsed: boolean;
  onToggle(name: string): void;
  docs: Map<string, FieldDoc>;
  connected: boolean;
  showSource: boolean;
}) {
  const modified = fields.filter((f) => f.modified && !f.readOnly).length;
  const saved = fields.filter((f) => f.saved).length;
  // The read-only reason is said once, in the header, instead of on every row.
  const ro = useMemo(() => readOnlySummary(fields), [fields]);
  const roLabel = ro.count === fields.length ? (fields.length > 1 ? 'All read-only' : 'Read-only') : `${ro.count} read-only`;
  // One comment above several fields (javaSource copies it to each): in full on the first row, a pointer on the rest.
  const rows = useMemo(() => {
    const firstByDoc = new Map<string, string>();
    return fields.map((f) => {
      const doc = lookupDoc(docs, f);
      let sharedWith: string | undefined;
      const described = typeof f.description === 'string' && f.description.trim() !== '';
      if (doc?.doc && !described) {
        sharedWith = firstByDoc.get(doc.doc);
        if (sharedWith === undefined) firstByDoc.set(doc.doc, tunableTitle(f));
      }
      return { field: f, doc, sharedWith };
    });
  }, [fields, docs]);
  const parts = group.name.split('.');
  const last = parts.pop();
  // The declared label replaces the class name; the class name stays in the tooltip.
  const label = typeof group.label === 'string' ? group.label.trim() : '';
  const description = typeof group.description === 'string' ? group.description.trim() : '';
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group={group.name}>
      <button className="tn-group-head" onClick={() => onToggle(group.name)} aria-expanded={!collapsed} title={group.className}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          <strong>{label || last}</strong>
          {parts.length > 0 && <span className="tn-group-path"> {parts.join('.')}</span>}
        </span>
        <span className="tn-group-meta">
          {ro.count > 0 && (
            <span className="tn-group-ro" title={ro.words || undefined}>
              <Icon d={IC.lock} size={12} />
              <span>
                {roLabel}
                {ro.short && <span className="tn-group-ro-why">: {ro.short}</span>}
              </span>
            </span>
          )}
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
          {ro.reason && (
            <p className="tn-group-desc tn-group-ro-note">
              <Icon d={IC.lock} size={12} />
              <span>
                {ro.short ? (
                  <>
                    <code className="mono">{ro.short}</code>: {ro.words === ro.reason ? ro.reason.slice(ro.reason.indexOf(':') + 1).trim() : ro.words}
                  </>
                ) : (
                  ro.words
                )}
              </span>
            </p>
          )}
          {rows.map(({ field, doc, sharedWith }) => (
            <TunableRow
              key={field.id}
              field={field}
              doc={doc}
              connected={connected}
              showSource={showSource}
              sharedWith={sharedWith}
              groupReason={ro.reason}
            />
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

/** What the page calls a live gain: its group and gain name, such as "Arm kP". */
function gainLabel(t: TopicInfo): string {
  const group = (typeof t.meta?.group === 'string' && t.meta.group) || t.name.split('/')[0];
  return `${group} ${gainName(t)}`;
}

/** The status and Revert cells of a live gain row, the same as a normal tunable's. */
function GainStatus({ name, label, modified }: { name: string; label: string; modified: boolean }) {
  const start = useGainStarts((s) => s.starts[name]);
  const connected = useRobot((s) => s.status === 'connected');
  const locked = useLiveTuningLocked();
  const [busy, setBusy] = useState(false);
  const revert = async () => {
    setBusy(true);
    try {
      await revertGain(name, label);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="tn-status-cell">
        {start !== undefined && (
          <div className="tn-default mono" title="The value when Kinetic connected to the robot">
            <span className="tn-default-label">Started at</span> <span className="tn-default-value">{formatTunableValue(start)}</span>
          </div>
        )}
        <div className="tn-states">
          {modified && (
            <span className="badge info tn-state" title="Differs from the value when Kinetic connected to the robot">
              <Icon d={IC.pencil} size={12} /> Modified
            </span>
          )}
        </div>
      </div>
      <div className="tn-actions">
        <button
          className={`btn small ghost icon tn-revert ${modified ? '' : 'idle'} ${busy ? 'busy' : ''}`}
          disabled={!connected || locked || !modified || busy}
          onClick={revert}
          title={locked ? `${LOCK_REASON.liveTuning}.` : 'Revert: back to the value when Kinetic connected to the robot'}
          aria-label={`Revert ${label}`}
        >
          {!busy && <Icon d={IC.revert} size={14} />}
        </button>
      </div>
    </>
  );
}

/**
 * "Live gains from robot code" (Kinetic.pidf(...) topics): number boxes that send a set command each.  The robot does
 * not save them, and sends no default: "Started at" is the first value seen on this connection (robot/gainStarts.ts),
 * and Revert goes back to it.
 */
const LiveGainsSection = memo(function LiveGainsSection({ topics, modified }: { topics: TopicInfo[]; modified: ReadonlySet<string> }) {
  const [collapsed, setCollapsed] = useState(false);
  const retakenAt = useGainStarts((s) => s.retakenAt);
  const modifiedCount = topics.filter((t) => modified.has(t.name)).length;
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
          {modifiedCount > 0 && (
            <span className="badge info">
              <Icon d={IC.pencil} size={12} /> {modifiedCount} modified
            </span>
          )}
          <span className="tn-group-count">{plural(topics.length, 'gain')}</span>
        </span>
      </button>
      {!collapsed && (
        <div className="tn-group-body">
          <p className="tn-group-desc">Not saved on the robot: set the starting value in Kinetic.pidf(...).</p>
          {retakenAt !== null && (
            <p className="tn-group-desc" role="status">
              Kinetic connected again at {new Date(retakenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, so Started at is the value each gain had then.
              Changes from before no longer read Modified.
            </p>
          )}
          {topics.map((t) => {
            const label = gainLabel(t);
            const m = t.meta ?? {};
            const range = rangeText({ name: t.name, type: 'double', declared: true, min: m.min, max: m.max, step: m.step, units: m.units });
            return (
              <div className={`tn-row ${modified.has(t.name) ? 'modified' : ''}`} key={t.name} data-topic={t.name}>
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
                <GainStatus name={t.name} label={label} modified={modified.has(t.name)} />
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

/** A group whose fields are all read-only starts closed (its header says why); every other group starts open. */
function startsCollapsed(g: TunableGroup | undefined): boolean {
  return !!g && g.fields.length > 0 && g.fields.every((f) => f.readOnly);
}

/** Kinetic's FTC motor catalog: a template ticks field at 0 derives from it, and the drive motor updates the project file. */
const MOTORS = parseMotorCatalog(catalogJson).motors;
/** Where a template project keeps kinetic.project.json (TA/). */
const PROJECT_JSON_FOLDER = 'TeamCode/src/main/assets/kinetic';

/** kinetic.project.json in `dir`'s template assets, parsed now (null when absent or not JSON). */
async function readProjectJson(dir: string): Promise<Record<string, unknown> | null> {
  try {
    const p = joinPath(dir, `${PROJECT_JSON_FOLDER}/kinetic.project.json`);
    if (!(await native.fs.exists(p))) return null;
    const v = JSON.parse((await native.fs.readText(p)).replace(/^\uFEFF/, '')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The Kinetic starter template's map in `dir`, read now (null when the folder has none). */
function readTemplateMap(dir: string) {
  return loadTemplateProject(async (rel) => {
    const p = joinPath(dir, rel);
    return (await native.fs.exists(p)) ? native.fs.readText(p) : null;
  });
}

export default function TunablesPage() {
  const robotGroups = useRobot((s) => s.tunables);
  const status = useRobot((s) => s.status);
  const hasTunablesFeature = useRobot((s) => s.hello?.features.tunables);
  const topics = useRobot((s) => s.topics);
  const oldAt = useOldSince([TUNABLES, ANY_VALUES]); // the tunables, and the live gains (topics)
  const liveLocked = useLiveTuningLocked();
  const navParams = useNav((s) => s.params);
  const connected = status === 'connected';
  const [projectDir] = useProjectDir();
  // A starter-template project: its map's label and units show for fields whose robot code sends none.
  const template = useTemplateProject().project;
  // A template ticks field at 0 means "derive": its description says what the robot runs.
  const published = useSetupResolution(projectDir);
  const groups = useMemo(() => withDerivedNotes(withMapMeta(robotGroups, template), template, published, MOTORS), [robotGroups, template, published]);
  const robotHasSource = useRobot((s) => s.hello?.features.source === true && !!s.hello?.build && s.source !== 'replay');
  const buildKey = useRobot((s) => `${s.host}:${s.port}|${s.hello?.build?.commit ?? s.hello?.build?.time ?? ''}`);

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<FieldFilters>({ modified: false, saved: false, readOnly: false });
  const [selection, setSelection] = useState<string | null>(null);
  // Groups the user opened or closed: a group whose fields are all read-only starts closed, every other group open.
  const [toggledGroups, setToggledGroups] = useState<Set<string>>(() => new Set());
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
  // The source badge only when the fields come from more than one source (a field not from Kinetic always shows it).
  const showSource = useMemo(() => new Set(allFields.map((f) => tunableSource(f))).size > 1, [allFields]);
  const gainTopics = useMemo(() => liveGainTopics(topics), [topics]);
  const gainStarts = useGainStarts((s) => s.starts);
  // Joined to one string, so the page re-renders when a gain's Modified state changes, not on every robot value.
  const modifiedGainKey = useRobot((s) => modifiedGains(gainTopics, s.values, gainStarts).join('\n'));
  const modifiedGainNames = useMemo(() => new Set(modifiedGainKey ? modifiedGainKey.split('\n') : []), [modifiedGainKey]);
  const modifiedCount = modifiedFields.length + modifiedGainNames.size;
  const totalCount = allFields.length + gainTopics.length;
  // The robot's snapshot text and overrides count (tunablesInfo) arrive only with a full tunables list, so after a
  // live change they are stale.  The same text in the same format is rebuilt from the current fields instead.
  // The count matches the snapshot's lines: every field that differs from the code, read-only ones included.
  const snapshot = useMemo(() => tunableSnapshot(groups), [groups]);
  const overrides = useMemo(() => allFields.filter((f) => f.modified).length, [allFields]);
  // When nothing differs any more (a revert), the snapshot closes and does not pop up again on the next change.
  useEffect(() => {
    if (!snapshot) setSnapOpen(false);
  }, [snapshot]);

  // Field Javadoc + markers: from the project sources in the desktop app with a project folder, else from the robot's
  // source snapshot (/api/source.zip, read once per robot build).  Silent when neither has them.
  const classKey = useMemo(() => Array.from(new Set(groups.map((g) => g.className))).sort().join('|'), [groups]);
  const fromProject = isElectron && !!projectDir;
  useEffect(() => {
    if (!classKey) return;
    if (!fromProject && !(connected && robotHasSource)) return;
    let alive = true;
    const names = classKey.split('|');
    const load = fromProject ? native.source.fieldDocs(projectDir, names) : robotFieldDocs(robotHttpUrl(HTTP_ENDPOINTS.sourceZip), buildKey, names);
    load.then((d) => alive && setDocs(indexDocs(Array.isArray(d) ? d : []))).catch(() => alive && setDocs(new Map()));
    return () => {
      alive = false;
    };
  }, [fromProject, projectDir, classKey, connected, robotHasSource, buildKey]);

  // Ctrl+F (Cmd+F on macOS) focuses the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isModKey(e) && e.key.toLowerCase() === 'f') {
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
    const closedByDefault = startsCollapsed(groups.find((g) => g.name === field.group));
    setToggledGroups((s) => {
      if (s.has(field.group) === closedByDefault) return s;
      const n = new Set(s);
      if (closedByDefault) n.add(field.group);
      else n.delete(field.group);
      return n;
    });
    window.setTimeout(() => {
      const el = listRef.current?.querySelector(`[data-tid="${CSS.escape(focus)}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        restartAnimation(el, 'tn-focus');
      }
    }, 80);
  }, [navParams, allFields, groups]);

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
  const visibleGains = useMemo(
    () =>
      selection != null
        ? []
        : gainTopics.filter((t) => {
            const m = t.meta ?? {};
            const field = {
              id: t.name,
              type: t.type,
              modified: modifiedGainNames.has(t.name),
              saved: false,
              readOnly: false,
              label: gainLabel(t),
              units: m.units,
              role: m.role,
              description: m.description,
            } as SearchableField;
            return fieldMatches(field, terms, filters);
          }),
    [gainTopics, modifiedGainNames, selection, terms, filters],
  );
  const visibleCount = visible.reduce((n, v) => n + v.fields.length, 0) + visibleGains.length;
  const filtering = terms.length > 0 || filters.modified || filters.saved || filters.readOnly;

  const toggleGroup = useCallback(
    (name: string) =>
      setToggledGroups((s) => {
        const n = new Set(s);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        return n;
      }),
    [],
  );
  // Picking a group in the tree opens it, also one whose fields are all read-only (closed by default).
  useEffect(() => {
    if (!selection || !startsCollapsed(useRobot.getState().tunables.find((g) => g.name === selection))) return;
    setToggledGroups((s) => (s.has(selection) ? s : new Set(s).add(selection)));
  }, [selection]);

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

  const revertAll = () =>
    confirmRevertAll({
      count: revertableCount(allFields),
      gains: () => {
        const s = useRobot.getState();
        return modifiedGains(liveGainTopics(s.topics), s.values, useGainStarts.getState().starts);
      },
      filtered: filtering || selection != null,
      onBusy: (b) => setBusy(b ? 'revert' : null),
    });

  const previewWrite = async (dirOverride?: string) => {
    if (!isElectron) {
      notify('Writing to your code needs the Kinetic desktop app, because it edits the .java and .kt files in your project folder.', 'warn');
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
      // Fields the project's starter-template map lists go to the file it names (no search); the rest are searched for.
      const { mapped, rest } = splitByMap(changes, await readTemplateMap(dir));
      // A new drive motor also updates kinetic.project.json (its rpm and, unless measured or typed, its wheel speed).
      const follow = selectorProjectWrite(mapped, mapped.length ? await readProjectJson(dir) : null, MOTORS);
      const [targetRes, searched] = await Promise.all([
        mapped.length ? native.source.writeTargets(dir, mapped.map((m) => m.edit), true) : [],
        rest.length ? native.source.writeTunables(dir, rest, true) : [],
      ]);
      // A target result names its class chain; it takes the field's class name so the preview matches it to the change.
      const fromMap = (Array.isArray(targetRes) ? targetRes : []).map((r, i) => (mapped[i] ? { ...r, className: mapped[i].change.className } : r));
      const order = new Map(changes.map((c, i) => [changeKey(c), i]));
      const at = (e: { className: string; field: string }) => order.get(changeKey(e)) ?? changes.length;
      const edits = [...fromMap, ...(Array.isArray(searched) ? searched : [])].sort((a, b) => at(a) - at(b));
      setDiff({ dir, changes, edits, mapped, project: follow ? { folder: joinPath(dir, PROJECT_JSON_FOLDER), ...follow } : null });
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
      {groups.length > 0 && <LastValues since={oldAt} />}
      <span className="page-sub">
        {connected && !modifiedFields.length && !allFields.some((f) => f.saved)
          ? 'Change a value to try it live, then keep it on the robot or write it back into your code.'
          : 'Try constants live, keep them on the robot, and write them back into your code.'}
      </span>
      <div className="toolbar tn-header-actions">
        <button
          className={`btn ${busy === 'revert' ? 'busy' : ''}`}
          disabled={!connected || busy != null || !(modifiedGainNames.size > 0 || allFields.some((f) => f.modified || f.saved))}
          onClick={revertAll}
          title="Every field back to its compiled default, and every live gain to its starting value; forgets the values saved on the robot"
        >
          {busy !== 'revert' && <Icon d={IC.revert} size={15} />} Revert all
        </button>
        <button
          className={`btn go ${busy === 'save' ? 'busy' : ''}`}
          disabled={!connected || !modifiedFields.length || busy != null}
          onClick={saveToRobot}
          title="Keep the changed values on the robot (/sdcard/FIRST/kinetic/tunables.json); they are applied at every robot start"
        >
          {busy !== 'save' && <Icon d={IC.upload} size={15} />} Keep on robot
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
          disabled={busy != null || !isElectron || !modifiedFields.length}
          onClick={() => void previewWrite()}
          title={
            !isElectron
              ? 'Needs the Kinetic desktop app: it edits the .java and .kt files in your project folder'
              : !modifiedFields.length
                ? 'Change a value first: nothing differs from your code yet'
                : 'Rewrite the field declarations in your Java code with the current values (preview first)'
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
            what="the robot's tunables"
            title="Not connected to the robot"
            hint={`Connect from the top bar (robot Wi-Fi: 192.168.43.1, simulator: localhost) to see and edit its tunables. The robot's code needs the ${PRODUCT} robot library.`}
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
  // Doc search only when there are docs to search (robot descriptions, or Javadoc from the project or the robot).
  const hasDocs = docs.size > 0 || allFields.some((f) => typeof f.description === 'string' && f.description.trim() !== '');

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
            placeholder={hasDocs ? 'Search name, group, or doc' : 'Search name or group'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearch('');
            }}
            aria-label="Search tunables"
            title={`${hasDocs ? 'Search name, group, type, or doc' : 'Search name, group, or type'} (${shortcutLabel('Ctrl+F')})`}
          />
          <span className="kbd tn-search-kbd" aria-hidden="true">
            {shortcutLabel('Ctrl+F')}
          </span>
        </div>
        <div className="tn-filters" role="group" aria-label="Filters">
          <button
            className={`tn-filter ${filters.modified ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, modified: !f.modified }))}
            aria-pressed={filters.modified}
          >
            <Icon d={IC.pencil} size={13} /> Modified <span className="tn-filter-n">{modifiedCount}</span>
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
        <div className="tn-filterbar-end">
          <span className="tn-count" aria-live="polite">
            {filtering || selection ? `${visibleCount} of ${plural(totalCount, 'field')}` : plural(totalCount, 'field')}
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
      </div>

      <div className="tn-body">
        <TreeView tree={tree} selection={selection} onSelect={setSelection} total={totalCount} modified={modifiedCount} />
        <div className={`tn-list panel ${oldAt != null ? 'tn-old' : ''}`} ref={listRef}>
          {visibleCount === 0 ? (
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
              {visibleGains.length > 0 && <LiveGainsSection topics={visibleGains} modified={modifiedGainNames} />}
              {visible.map(({ group, fields }) => (
                <GroupSection
                  key={group.name}
                  group={group}
                  fields={fields}
                  collapsed={startsCollapsed(group) !== toggledGroups.has(group.name) && !filtering}
                  onToggle={toggleGroup}
                  docs={docs}
                  connected={connected}
                  showSource={showSource}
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
