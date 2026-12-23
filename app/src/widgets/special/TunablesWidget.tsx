// "Tunables" card (type tunableList): every tunable of the robot on a dashboard tab, with a
// search box, a Changed only filter, Revert all, and a per-row Revert.  The single-field card is `tunable`
// (widgets/basic/inputs.tsx); this one is never named `tunables` so the two are not confused.
// Layout follows the card's width, measured in columns of the standard 64 px grid so it holds at every grid size: below 6
// columns each editor sits under its name and an array or matrix shows a one-line summary and a link to the Tunables page
// instead of its editor.  The list never scrolls sideways.  Search and the revert flow are shared with the Tunables page (components/tunables/search.ts and
// revertAll.ts).  Offline with cached values the rows stay, read-only; a live-tuning lock disables the editors.
// Styling uses the shared classes (btn, badge, input, tn-filter, tn-banner) plus inline layout, all from theme tokens.
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TunableField, TunableGroup } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { navigate, openDoc } from '../../lib/nav';
import { GAP } from '../../dashboard/layoutStore';
import { DEFAULT_GRID_SIZE } from '../../dashboard/layoutSettings';
import { WidgetState } from '../basic/common';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { TunableEditor, formatTunableValue, tunableArrayDepth, useLiveTuningLocked, useTunableLock } from '../../components/tunables/TunableEditor';
import { LOCK_REASON, tunableTitle } from '../../components/tunables/tunableMeta';
import { fieldMatches, searchTerms, type FieldFilters } from '../../components/tunables/search';
import { confirmRevertAll, revertableCount, revertField } from '../../components/tunables/revertAll';
import { plural } from '../../lib/text';
import '../../components/tunables/tunables.css';

/** Saved settings: none yet (the search and the Changed only filter are per session). */
export type TunableListConfig = Record<string, never>;

/**
 * The content width (px) of a card `cols` columns wide on the standard 64 px grid.  The breakpoints below are widths,
 * not column counts of the current grid, so a Compact (48 px) grid never squeezes the wide layout into too little room
 * and a 128 px grid does not stack a card that has space.
 */
const colsPx = (cols: number) => cols * DEFAULT_GRID_SIZE - GAP;
/**
 * Narrower than this, each editor sits under its name.  The spec's floor is 5 columns; at 5 a compact number editor
 * with its Read-only or Locked tag (about 180 px) does not fit beside a readable name, so 5 stacks too.
 */
const STACK_BELOW_PX = colsPx(6);
/** Narrower than this, an array or matrix shows a summary plus "Edit on the Tunables page". */
const ARRAY_INLINE_FROM_PX = colsPx(6);
/** From this width the header is one row. */
const ONE_ROW_HEADER_FROM_PX = colsPx(7);
/** One row's height before it is drawn (content-visibility placeholder). */
const ROW_INTRINSIC_PX = 56;

const OPEN_PAGE_ICON = 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5';
/**
 * A Java identifier with line-break chances after "_" and "." and between camelCase words, so a long name wraps at a
 * word boundary in a narrow card instead of mid-word.
 */
function softBreaks(text: string) {
  const parts = text.split(/(?<=_)|(?<=\.)(?=[A-Za-z])|(?<=[a-z0-9])(?=[A-Z])/);
  if (parts.length < 2) return text;
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 && <wbr />}
      {p}
    </span>
  ));
}

const Icon = ({ d, size = 14 }: { d: string; size?: number }) => <LineIcon className="tn-ic" d={d} size={size} />;

/** Field is changed: its value differs from the code (read-only fields cannot be changed here). */
const isChanged = (f: TunableField) => f.modified && !f.readOnly;
const NO_FILTERS: FieldFilters = { modified: false, saved: false, readOnly: false };

// ------------------------------------------------------------------------------------------------ styles

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0, minHeight: 0 },
  // 8 px between the header's lines and before the first group heading (its top margin), the same as between groups.
  header: { flex: 'none', display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' },
  line: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, minWidth: 0 },
  searchWrap: { position: 'relative', flex: '1 1 120px', minWidth: 0, color: 'var(--muted)' },
  searchIcon: { position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', display: 'flex' },
  search: { width: '100%', minWidth: 0, height: 'var(--control-h-sm, 28px)', minHeight: 0, paddingLeft: 30, fontSize: 13 },
  count: { flex: 'none', fontSize: 12, color: 'var(--text-2)', whiteSpace: 'nowrap' },
  chip: { height: 28, padding: '0 8px', fontSize: 12 },
  pushRight: { marginLeft: 'auto' },
  danger: { color: 'var(--stop)', borderColor: 'var(--stop)', background: 'transparent', paddingInline: 8 },
  notice: { margin: 0, padding: '5px 10px', fontSize: 12, lineHeight: 1.4, gap: 8, alignItems: 'center', animation: 'none' },
  list: { flex: '1 1 0', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '0 8px 8px' },
  groupHead: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    margin: '8px 0 2px',
    padding: '0 2px 4px',
    borderBottom: '1px solid var(--border)',
    fontSize: 12,
    fontWeight: 700,
    color: 'var(--text)',
    minWidth: 0,
  },
  groupCount: { marginLeft: 'auto', flex: 'none', fontWeight: 500, color: 'var(--text-2)' },
  row: {
    display: 'grid',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 4,
    padding: '6px 2px',
    borderBottom: '1px solid var(--border)',
    minWidth: 0,
    contentVisibility: 'auto',
    containIntrinsicSize: `auto ${ROW_INTRINSIC_PX}px`,
  },
  nameCell: { gridArea: 'name', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 6px', minWidth: 0 },
  name: { minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--text)', overflowWrap: 'break-word' },
  javaName: { flexBasis: '100%', minWidth: 0, fontSize: 11.5, color: 'var(--text-2)', overflowWrap: 'break-word' },
  editCell: { gridArea: 'editor', minWidth: 0 },
  revertCell: { gridArea: 'revert', display: 'flex', justifyContent: 'flex-end', minWidth: 28 },
  summary: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'wrap' },
  summaryText: { flex: '1 1 80px', minWidth: 0, fontSize: 12.5, color: 'var(--text-2)' },
  /** Wraps instead of clipping in the narrowest cards. */
  summaryBtn: { minWidth: 0, maxWidth: '100%', whiteSpace: 'normal', textAlign: 'center' },
  stateBox: { flex: '1 1 0', minHeight: 0, display: 'flex' },
} satisfies Record<string, CSSProperties>;

const GRID_STACKED: CSSProperties = { gridTemplateColumns: 'minmax(0, 1fr) auto', gridTemplateAreas: "'name revert' 'editor editor'" };
const GRID_WIDE: CSSProperties = { gridTemplateColumns: 'minmax(0, 1fr) minmax(200px, 1.5fr) auto', gridTemplateAreas: "'name editor revert'" };

// ------------------------------------------------------------------------------------------------ row

const TunableListRow = memo(function TunableListRow({
  field,
  stacked,
  arraysInline,
  connected,
}: {
  field: TunableField;
  stacked: boolean;
  arraysInline: boolean;
  connected: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const lockReason = useTunableLock(field);
  const title = tunableTitle(field);
  const hasLabel = title !== field.name;
  const canRevert = connected && !field.readOnly && !lockReason && (field.modified || field.saved);
  const isArray = tunableArrayDepth(field.type) >= 1;
  const isMatrix = tunableArrayDepth(field.type) >= 2;
  // A matrix inline must fit its cell: wider than the cell, it would scroll sideways, so the row shows the summary and
  // the link instead until the cell is as wide as the matrix needs (measured when it last overflowed).
  const editRef = useRef<HTMLDivElement>(null);
  const [needW, setNeedW] = useState(0);
  const [cellW, setCellW] = useState(0);
  const valueKey = useMemo(() => (isMatrix ? JSON.stringify(field.value) : ''), [isMatrix, field.value]);
  useLayoutEffect(() => setNeedW(0), [valueKey]);
  const matrixTooWide = isMatrix && arraysInline && needW > 0 && cellW < needW;
  useLayoutEffect(() => {
    const el = editRef.current;
    if (!el || !isMatrix || !arraysInline) return;
    const check = () => {
      const w = el.clientWidth;
      setCellW(w);
      const sc = el.querySelector<HTMLElement>('.tn-matrix-scroll');
      if (sc && sc.scrollWidth > sc.clientWidth + 1) setNeedW(w + sc.scrollWidth - sc.clientWidth);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMatrix, arraysInline, valueKey, matrixTooWide]);
  const summary = isArray && (!arraysInline || matrixTooWide) ? formatTunableValue(field.value) : '';

  const revert = async () => {
    setBusy(true);
    try {
      await revertField(field);
    } finally {
      setBusy(false);
    }
  };

  const revertTitle = !connected
    ? 'Connect to the robot to revert this value.'
    : lockReason
      ? `${lockReason}.`
      : field.modified || field.saved
        ? 'Back to the compiled default (also forgets the value saved on the robot)'
        : 'Already the compiled default';

  return (
    <div className="tl-row" style={{ ...S.row, ...(stacked ? GRID_STACKED : GRID_WIDE) }} data-tid={field.id}>
      <div style={S.nameCell}>
        <span className={hasLabel ? '' : 'mono'} style={S.name} title={field.id}>
          {hasLabel ? title : softBreaks(field.name)}
        </span>
        {isChanged(field) && (
          <span className="badge info" title="Differs from the value compiled into the code">
            <Icon d={LINE_ICONS.pencil} size={12} /> Changed
          </span>
        )}
        {field.saved && (
          <span className="badge ok" title="An override is saved on the robot and applied every time the robot starts.">
            <Icon d={LINE_ICONS.check} size={12} /> Saved
          </span>
        )}
        {hasLabel && (
          <span className="mono" style={S.javaName} title={field.id}>
            {softBreaks(field.name)}
          </span>
        )}
      </div>
      <div style={S.editCell} ref={editRef}>
        {summary ? (
          <div style={S.summary}>
            <span className="mono truncate" style={S.summaryText} title={summary} data-audit-allow-truncate>
              {summary}
            </span>
            <button
              type="button"
              className="btn small"
              style={S.summaryBtn}
              onClick={() => navigate('tunables', { focus: field.id })}
              title="This list is too wide for the card: edit it on the Tunables page"
            >
              Edit on the Tunables page
            </button>
          </div>
        ) : (
          <TunableEditor field={field} compact />
        )}
      </div>
      <div style={S.revertCell}>
        {!field.readOnly && (
          <button
            type="button"
            className={`btn icon small ghost ${busy ? 'busy' : ''}`}
            disabled={!canRevert || busy}
            onClick={() => void revert()}
            title={revertTitle}
            aria-label={`Revert ${title}`}
          >
            {!busy && <Icon d={LINE_ICONS.revert} size={14} />}
          </button>
        )}
      </div>
    </div>
  );
});

// ------------------------------------------------------------------------------------------------ group

function groupTitle(g: TunableGroup): string {
  const label = typeof g.label === 'string' ? g.label.trim() : '';
  if (label) return label;
  return g.name.split('.').filter(Boolean).pop() || g.name || 'Constants';
}

// ------------------------------------------------------------------------------------------------ card

function TunablesCard({ width }: WidgetProps<TunableListConfig>) {
  const groups = useRobot((s) => s.tunables);
  const connected = useRobot((s) => s.status === 'connected');
  const hasTunablesFeature = useRobot((s) => s.hello?.features.tunables);
  const liveLocked = useLiveTuningLocked();
  const stacked = width < STACK_BELOW_PX;
  const arraysInline = width >= ARRAY_INLINE_FROM_PX;
  const oneRowHeader = width >= ONE_ROW_HEADER_FROM_PX;

  const [query, setQuery] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const allFields = useMemo(() => groups.flatMap((g) => g.fields), [groups]);
  const changed = useMemo(() => allFields.filter(isChanged).length, [allFields]);
  const revertable = useMemo(() => revertableCount(allFields), [allFields]);
  const terms = useMemo(() => searchTerms(query), [query]);
  const visible = useMemo(() => {
    const out: { group: TunableGroup; fields: TunableField[] }[] = [];
    for (const g of groups.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      // Changed only shows exactly the fields the count and the Changed badge mark (read-only fields never count).
      const fields = g.fields.filter((f) => (!changedOnly || isChanged(f)) && fieldMatches(f, terms, NO_FILTERS));
      if (fields.length) out.push({ group: g, fields });
    }
    return out;
  }, [groups, terms, changedOnly]);
  const filtering = terms.length > 0 || changedOnly;

  if (!allFields.length) {
    if (!connected) return <WidgetState kind="offline" hint="Connect to the robot to see and edit its tunables." />;
    return (
      <WidgetState
        kind="empty"
        icon="sliders"
        title="No tunables from the robot yet"
        hint={
          hasTunablesFeature === false
            ? 'The robot code was built without tunables support.'
            : 'Add @KineticTunable to a constant (see the tuning guide), and it shows here.'
        }
        action={{ label: 'Open the guide', icon: 'help', onClick: () => void openDoc('tuning.md') }}
      />
    );
  }

  const revertAllTitle = !connected
    ? 'Connect to the robot to revert.'
    : liveLocked
      ? `${LOCK_REASON.liveTuning}.`
      : revertable === 0
        ? 'Nothing to revert: every tunable equals the value compiled into the code.'
        : 'Reverts every changed field to its compiled default, including any the search hides, and forgets the values saved on the robot.';

  const search = (
    <div style={S.searchWrap}>
      <span style={S.searchIcon} aria-hidden="true">
        <Icon d={LINE_ICONS.search} size={14} />
      </span>
      <input
        className="input"
        style={S.search}
        type="text"
        placeholder="Search tunables"
        aria-label="Search tunables"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && query) {
            e.stopPropagation();
            setQuery('');
          }
        }}
      />
    </div>
  );
  const chip = (
    <button
      type="button"
      className={`tn-filter ${changedOnly ? 'active' : ''}`}
      style={S.chip}
      aria-pressed={changedOnly}
      onClick={() => setChangedOnly((v) => !v)}
      title="Show only the fields that differ from the code"
    >
      Changed only
    </button>
  );
  const count = (
    <span style={S.count} aria-live="polite">
      {changed} changed
    </span>
  );
  const revertAll = (
    <button
      type="button"
      className={`btn small ${busy ? 'busy' : ''}`}
      style={oneRowHeader ? S.danger : { ...S.danger, ...S.pushRight }}
      disabled={!connected || liveLocked || revertable === 0 || busy}
      onClick={() => void confirmRevertAll({ count: revertable, filtered: filtering, onBusy: setBusy })}
      title={revertAllTitle}
    >
      {!busy && oneRowHeader && <Icon d={LINE_ICONS.revert} size={13} />} Revert all
    </button>
  );
  const openPage = (
    <button
      type="button"
      className="btn icon small ghost"
      onClick={() => navigate('tunables')}
      title="Open the Tunables page"
      aria-label="Open the Tunables page"
    >
      <Icon d={OPEN_PAGE_ICON} size={14} />
    </button>
  );

  const q = query.trim();
  return (
    <div style={S.root}>
      <div style={S.header}>
        {oneRowHeader ? (
          <div style={S.line}>
            {search}
            {chip}
            {count}
            {revertAll}
            {openPage}
          </div>
        ) : (
          <>
            <div style={S.line}>
              {search}
              {count}
            </div>
            <div style={S.line}>
              {chip}
              {revertAll}
              {openPage}
            </div>
          </>
        )}
        {!connected && (
          <div className="tn-banner warn" role="status" style={S.notice}>
            <Icon d={LINE_ICONS.warn} size={14} />
            <span>Not connected: showing the last values from the robot.</span>
          </div>
        )}
        {connected && liveLocked && (
          <div className="tn-banner warn" role="status" style={S.notice} title="The values show here, but the robot refuses changes until its code unlocks them.">
            <Icon d={LINE_ICONS.lock} size={14} />
            <span>{LOCK_REASON.liveTuning}</span>
          </div>
        )}
      </div>
      {visible.length === 0 ? (
        <div className="ws-host" style={S.stateBox}>
          {q ? (
            <WidgetState
              kind="empty"
              icon="list"
              title={`No tunables match “${q}”`}
              hint={changedOnly ? 'Only changed fields are shown. Clear the search, or show every field.' : 'Try another name, unit, or role.'}
              action={{ label: 'Clear search', icon: 'refresh', onClick: () => setQuery('') }}
            />
          ) : (
            <WidgetState
              kind="clear"
              title="No changed tunables"
              hint="Every tunable equals the value compiled into the code."
              action={{ label: 'Show all', icon: 'list', onClick: () => setChangedOnly(false) }}
            />
          )}
        </div>
      ) : (
        <div style={S.list} data-scroll-list>
          {visible.map(({ group, fields }) => (
            <section key={group.name}>
              <div style={S.groupHead} title={group.className || group.name} role="heading" aria-level={3}>
                <span className="truncate" style={{ minWidth: 0 }}>
                  {groupTitle(group)}
                </span>
                <span style={S.groupCount}>{plural(fields.length, 'field')}</span>
              </div>
              {fields.map((f) => (
                <TunableListRow key={f.id} field={f} stacked={stacked} arraysInline={arraysInline} connected={connected} />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export const tunableListWidget: WidgetDefinition<TunableListConfig> = {
  type: 'tunableList',
  name: 'Tunables',
  category: 'Tuning',
  description: 'Every tunable constant on a tab: search, edit, and revert them without leaving the dashboard.',
  icon: 'sliders',
  bodyPadding: 0,
  defaultSize: { w: 5, h: 6 },
  minSize: { w: 4, h: 3 },
  defaultConfig: () => ({}),
  component: TunablesCard,
};
