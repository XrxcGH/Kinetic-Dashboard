// Readouts ('readouts'): a short list of labeled values (a <dl>: the label left, the value right
// with muted units; numbers and positions in mono, words in the UI font).  A row may set its look to Under the label:
// the label on its own line and the value centered under it in balanced lines (long status text).  Each row reads one
// topic as a number, a yes or no, text, or a position; a row may carry a role bind on items.N.topic, so the default
// tabs' rows find the status line, the heading, the position, the tags seen, the game piece, and the camera target on
// any team's robot.  Rows that the robot does not send (once its topic list is
// complete) fold into one footer, "Not sent: Tags seen, Game piece", with Show me how.  Rows scroll inside the card when
// it is shorter than its rows; nothing clips: a value too wide for its row wraps (a position between x and y, its units
// always with the last number), and a long label wraps too.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TopicInfo, TopicValue } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { readRoles, resolveBind, resolveRoles, type BindId, type RoleBind, type RoleKey } from '../../dashboard/roleBind';
import { SlotHelpDialog } from '../../dashboard/SlotHelpDialog';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { formatNumber, formatValue } from '../../lib/format';
import { listText } from '../../lib/text';
import { Field, FieldGrid, NumberInput, Seg, STATUS_GLYPH, StateIcon, TopicPicker, WidgetState, missingHint, missingTitle, shortName, useOpModeSeen } from './common';
import { levelMark, numberOf, statusLevelOf, type Tone } from './RobotStatusWidget';
import './robotStatus.css';

// ------------------------------------------------------------------------------------------------ config

export type ReadoutFormat = 'number' | 'bool' | 'text' | 'pose';

/** Where a row's value sits: beside its label (today's look, and the look of a row without the field) or under it. */
export type ReadoutLook = 'beside' | 'under';

export interface ReadoutItem {
  label: string;
  /** '' = automatic (the row's role bind) or not chosen. */
  topic: string;
  format: ReadoutFormat;
  units?: string;
  precision?: number;
  trueText?: string;
  falseText?: string;
  /** Set by a heading bind that fell back to the robot's pose: the value is the pose's heading (radians). */
  fromPose?: boolean;
  /** Absent (older layouts) is 'beside'. */
  look?: ReadoutLook;
}

export interface ReadoutsConfig {
  items: ReadoutItem[];
  roles?: RoleBind[];
  slot?: string;
}

const FORMATS: readonly ReadoutFormat[] = ['number', 'bool', 'text', 'pose'];
const LOOKS: readonly ReadoutLook[] = ['beside', 'under'];

/** The Setup tab's rows (no Status row, Robot status shows it), each with an optional bind: the gallery card starts the same way. */
export function readoutsDefaults(): ReadoutsConfig {
  return {
    items: [
      { label: 'Heading', topic: '', format: 'number', units: 'deg', precision: 1 },
      { label: 'Position', topic: '', format: 'pose' },
      { label: 'Tags seen', topic: '', format: 'number', precision: 0 },
      { label: 'Game piece', topic: '', format: 'bool', trueText: 'Loaded', falseText: 'Empty' },
      { label: 'Target in view', topic: '', format: 'bool', trueText: 'Yes', falseText: 'No' },
    ],
    roles: [
      { key: 'items.0.topic', bind: 'heading', optional: true },
      { key: 'items.1.topic', bind: 'position', optional: true },
      { key: 'items.2.topic', bind: 'tagCount', optional: true },
      { key: 'items.3.topic', bind: 'gamePiece', optional: true },
      { key: 'items.4.topic', bind: 'vision', optional: true },
    ],
  };
}

/** The format that suits a topic: yes or no for booleans, a position for poses, text for strings, else a number. */
export function formatFor(t: TopicInfo | undefined): ReadoutFormat {
  if (!t) return 'number';
  if (t.type === 'boolean') return 'bool';
  if (t.kind === 'pose') return 'pose';
  if (t.type === 'string') return 'text';
  return 'number';
}

/** A new row for a topic: its label (meta.label or the leaf) and the format and units that suit it. */
export function itemFor(t: TopicInfo): ReadoutItem {
  const label = (typeof t.meta?.label === 'string' && t.meta.label.trim()) || shortName(t.name) || t.name;
  const format = formatFor(t);
  const units = typeof t.meta?.units === 'string' && t.meta.units.trim() && format !== 'bool' && format !== 'text' ? t.meta.units.trim() : undefined;
  return { label, topic: t.name, format, ...(units ? { units } : {}) };
}

/**
 * The items of a saved config, each with the fields the card needs (older or hand-edited rows are tolerated).  A look
 * that is not one of LOOKS is dropped, so the row shows beside its label.
 */
export function readItems(config: Partial<ReadoutsConfig> | undefined): ReadoutItem[] {
  const raw = Array.isArray(config?.items) ? config.items : [];
  return raw.map((it) => {
    const o = (it && typeof it === 'object' ? it : {}) as Partial<ReadoutItem>;
    const item: ReadoutItem = {
      ...o,
      label: typeof o.label === 'string' ? o.label : '',
      topic: typeof o.topic === 'string' ? o.topic.trim() : '',
      format: FORMATS.includes(o.format as ReadoutFormat) ? (o.format as ReadoutFormat) : 'number',
    };
    if ('look' in item && !LOOKS.includes(item.look as ReadoutLook)) delete item.look;
    return item;
  });
}

/** A row's look: 'beside' unless it was set to 'under'. */
export const lookOf = (item: ReadoutItem): ReadoutLook => (item.look === 'under' ? 'under' : 'beside');

/** true for the formats whose values are numbers (set in mono so digits line up); words use the UI font. */
export const monoValue = (format: ReadoutFormat): boolean => format === 'number' || format === 'pose';

/** The row index of an items.N.topic key, or -1. */
function indexOfKey(key: unknown): number {
  const m = typeof key === 'string' ? /^items\.(\d{1,4})\.topic$/.exec(key) : null;
  return m ? Number(m[1]) : -1;
}

/** Each row's bind, by row index. */
export function bindsByRow(config: Partial<ReadoutsConfig> | undefined): Map<number, RoleBind> {
  const out = new Map<number, RoleBind>();
  for (const b of readRoles(config as unknown as Record<string, unknown>)) {
    const i = indexOfKey(b.key);
    if (i >= 0) out.set(i, b);
  }
  return out;
}

/**
 * The binds after the rows were reordered or removed: `order[n]` is the old index of the row now at n.  A bind
 * follows its row; the binds of removed rows go; binds on other keys stay.  undefined when no bind is left.
 */
export function remapRoles(roles: readonly RoleBind[] | undefined, order: readonly number[]): RoleBind[] | undefined {
  if (!Array.isArray(roles)) return undefined;
  const out: RoleBind[] = [];
  for (const b of roles) {
    const old = indexOfKey(b?.key);
    if (old < 0) {
      out.push(b);
      continue;
    }
    const now = order.indexOf(old);
    if (now >= 0) out.push({ ...b, key: `items.${now}.topic` as RoleKey });
  }
  return out.length ? out : undefined;
}

// ------------------------------------------------------------------------------------------------ values

export interface ReadoutText {
  text: string;
  units?: string;
  tone: Tone | 'plain';
  /** A glyph before the text (status is never color alone). */
  glyph?: string;
}

/** A yes or no from a topic value (booleans, 0 and 1, and the words true and false), else null. */
export function boolOf(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 0 ? false : v === 1 ? true : null;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
  }
  return null;
}

const RAD_TO_DEG = 180 / Math.PI;

/**
 * The words for one row's value (null = no value yet).  `heading` is true for a heading row (its bind, or a pose
 * heading): such a value in radians shows in degrees.  `level` is the status level for a status row.
 */
export function readoutText(item: ReadoutItem, v: unknown, opts: { metaUnits?: string; heading?: boolean; level?: unknown } = {}): ReadoutText | null {
  if (v === undefined || v === null) return null;
  const metaUnits = opts.metaUnits?.trim() || undefined;
  switch (item.format) {
    case 'bool': {
      const b = boolOf(v);
      if (b === null) return { text: formatValue(v), tone: 'plain' };
      return b
        ? { text: item.trueText?.trim() || 'Yes', glyph: STATUS_GLYPH.ok, tone: 'ok' }
        : { text: item.falseText?.trim() || 'No', glyph: STATUS_GLYPH.err, tone: 'err' };
    }
    case 'pose': {
      if (!Array.isArray(v) || v.length < 2) return { text: formatValue(v), tone: 'plain' };
      const x = numberOf(v[0]);
      const y = numberOf(v[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { text: '–', tone: 'off' };
      const p = item.precision ?? 1;
      return { text: `x ${formatNumber(x, p)}, y ${formatNumber(y, p)}`.replace(/-(?=\d)/g, '−'), units: item.units?.trim() || metaUnits || 'in', tone: 'plain' };
    }
    case 'text': {
      const text = typeof v === 'string' ? v : formatValue(v);
      const mark = levelMark(statusLevelOf(opts.level));
      return mark.glyph ? { text, glyph: mark.glyph, tone: mark.tone } : { text, tone: 'plain' };
    }
    default: {
      let n: number;
      let units = item.units?.trim() || metaUnits;
      if (item.fromPose) {
        // A pose's heading is radians (protocol: [x, y, headingRadians]).
        n = Array.isArray(v) ? numberOf(v[2]) * RAD_TO_DEG : NaN;
        units = 'deg';
      } else {
        n = numberOf(v);
        if (opts.heading && Number.isFinite(n) && units && /^rad/i.test(units)) {
          n *= RAD_TO_DEG;
          units = 'deg';
        }
      }
      if (!Number.isFinite(n)) return typeof v === 'string' ? { text: v, tone: 'plain' } : { text: '–', tone: 'off' };
      const text = formatNumber(n, item.precision);
      const half = (item.fromPose || opts.heading) && /^-180(\.0*)?$/.test(text); // the same heading as 180
      return { text: text.replace(/^-/, half ? '' : '−'), ...(units ? { units } : {}), tone: 'plain' };
    }
  }
}

/**
 * What a row shows:
 *   value       a value is here
 *   waiting     the topic is set and no value came yet
 *   missing     the topic is set (the user's choice) and the robot's full topic list does not have it
 *   looking     automatic, and the topic list is not complete yet
 *   unresolved  automatic, and the complete topic list has nothing for it (it folds into the footer)
 *   unchosen    no topic and no bind
 */
export type RowState = 'value' | 'waiting' | 'missing' | 'looking' | 'unresolved' | 'unchosen';

export function rowState(item: ReadoutItem, bound: boolean, topics: Record<string, TopicInfo>, listed: boolean, hasValue: boolean): RowState {
  if (!item.topic) return bound ? (listed ? 'unresolved' : 'looking') : 'unchosen';
  if (hasValue) return 'value';
  if (listed && !topics[item.topic]) return 'missing';
  return 'waiting';
}

/** true for the row that shows the robot's status line (its bind, its topic's role, or the library's name). */
export function isStatusRow(item: ReadoutItem, bind: RoleBind | undefined, t: TopicInfo | undefined): boolean {
  if (item.format !== 'text') return false;
  if (bind?.bind === 'status' && (bind.role ?? 'status') === 'status') return true;
  return t?.meta?.role === 'status' || item.topic === 'Robot/Status';
}

// ------------------------------------------------------------------------------------------------ widget

interface RowView {
  i: number;
  item: ReadoutItem;
  bind?: RoleBind;
  state: RowState;
  shown: ReadoutText | null;
}

/** The binds of the rows that found nothing, once each, in row order: what "Show me how" lists for this card. */
export function rowsHelp(rows: readonly { bind?: RoleBind }[]): BindId[] {
  const out: BindId[] = [];
  for (const r of rows) {
    const id = r.bind?.bind;
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

const NBSP = ' ';

/** The unit after a number: "°" right behind it for degrees, else a space and the unit. */
function unitText(units: string, space: string): string {
  return /^deg(rees)?$/i.test(units) ? '°' : space + units;
}

/**
 * A value's words as they wrap: a position ("x 12.3, y 45.6") may break only between x and y, so each coordinate keeps
 * its letter (a non-breaking space inside each); other values wrap at their own spaces.
 */
export function wrapText(format: ReadoutFormat, text: string): string {
  return format === 'pose' ? text.replace(/\b([xy]) /g, `$1${NBSP}`) : text;
}

function ReadoutValue({ row }: { row: RowView }) {
  const { state, shown, item } = row;
  const opModeSeen = useOpModeSeen();
  if (state === 'value' && shown) {
    const tone = shown.tone === 'plain' ? '' : ` tone-${shown.tone}`;
    const full = `${shown.glyph ? shown.glyph + ' ' : ''}${shown.text}${shown.units ? unitText(shown.units, ' ') : ''}`;
    return (
      // Nothing truncates: a value too wide for its row wraps, with the glyph on its first word and the units on its
      // last (non-breaking spaces join them).
      <span className={`rdout-value${monoValue(item.format) ? ' mono' : ''}${tone}`} title={`${full}\n${item.topic}`}>
        {shown.glyph && (
          <span className="rdout-glyph" aria-hidden>
            {shown.glyph}
            {NBSP}
          </span>
        )}
        <span className="rdout-text">{wrapText(item.format, shown.text)}</span>
        {shown.units && <span className="rdout-units">{unitText(shown.units, NBSP)}</span>}
      </span>
    );
  }
  const word: Record<Exclude<RowState, 'value'>, [string, string]> = {
    waiting: ['–', `Waiting for ${item.topic}`],
    missing: ['–', `${missingTitle(item.topic, opModeSeen, item.label, true)}\n${missingHint(item.topic, opModeSeen)}`],
    looking: ['Looking…', 'Connected. Looking for this value.'],
    unresolved: ['Not sent', 'This robot does not send it yet.'],
    unchosen: ['No topic', 'Choose a topic in the settings of this card.'],
  };
  const [text, tip] = word[state === 'value' ? 'waiting' : state];
  return (
    <span className="rdout-value tone-off" title={tip}>
      <span className="rdout-text" aria-hidden={state === 'missing' || undefined}>
        {text}
      </span>
      {/* A dash says nothing to a screen reader, so a row without its topic also says why. */}
      {state === 'missing' && <span className="sr-only">{missingTitle(item.topic, opModeSeen, item.label, true)}</span>}
    </span>
  );
}

/** Content height below which the "Not sent" footer scrolls with the rows instead of taking a fixed line (3×2). */
export const FOOT_IN_LIST_PX = 110;

/**
 * The least height of the rows' scroll box (two rows; robotStatus.css .rdout-scroll has the same floor): a fixed
 * footer that would leave the rows less than this scrolls with them instead, so the box never shows a sliver of a row.
 */
export const MIN_ROWS_PX = 48;

/** The gap between the rows and a fixed footer (robotStatus.css .rdout gap). */
const FOOT_GAP_PX = 4;

/**
 * true when a fixed footer `footH` px tall would leave the rows of a `boxH` px tall card less than MIN_ROWS_PX (a footer
 * that wraps onto two lines in a narrow card): the footer then scrolls with the rows.  Exported for tests.
 */
export function footSqueezesRows(boxH: number, footH: number): boolean {
  return boxH > 0 && footH > 0 && boxH - footH - FOOT_GAP_PX < MIN_ROWS_PX;
}

function ReadoutsWidget({ config, height, editing }: WidgetProps<ReadoutsConfig>) {
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const topics = useRobot((s) => s.topics);
  const openSettings = useOpenSettings();
  const [helpOpen, setHelpOpen] = useState(false);
  // The card's box and the footer, measured so a fixed footer never squeezes the rows (footSqueezesRows).
  const rootRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const [squeezed, setSqueezed] = useState(false);

  const items = useMemo(() => readItems(config), [config]);
  const binds = useMemo(() => bindsByRow(config), [config]);
  // The status level that goes with a status row: found the way the Robot status card finds it.
  const statusIdx = items.findIndex((it, i) => !!it.topic && isStatusRow(it, binds.get(i), topics[it.topic]));
  const levelTopic = useMemo(() => {
    if (statusIdx < 0) return '';
    const r = resolveBind({ topics }, { key: 'items.0.topic', bind: 'status', role: 'statusLevel' }, new Map());
    return typeof r?.value === 'string' ? r.value : '';
  }, [statusIdx, topics]);
  const names = useMemo(() => [...items.map((it) => it.topic), levelTopic], [items, levelTopic]);
  const values = useTopicValues(names) as (TopicValue | undefined)[];
  const level = levelTopic ? values[values.length - 1] : undefined;

  const rows: RowView[] = items.map((item, i) => {
    const bind = binds.get(i);
    const v = item.topic ? values[i] : undefined;
    const t = item.topic ? topics[item.topic] : undefined;
    const metaUnits = typeof t?.meta?.units === 'string' ? t.meta.units : undefined;
    const shown = v === undefined ? null : readoutText(item, v, { metaUnits, heading: bind?.bind === 'heading', level: i === statusIdx ? level : undefined });
    return { i, item, bind, shown, state: rowState(item, !!bind, topics, listed, shown !== null) };
  });

  const hasFoot = rows.some((r) => r.state === 'unresolved') && rows.some((r) => r.state !== 'unresolved');
  // In a short card (3×2) a fixed footer would leave the rows less than one line, so it scrolls with them instead; the
  // same when the footer wraps and would leave the rows under MIN_ROWS_PX.  The footer is about as tall in either place,
  // so the choice does not flip back and forth.
  const footInList = hasFoot && (height < FOOT_IN_LIST_PX || squeezed);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!hasFoot || !root) {
      setSqueezed(false);
      return;
    }
    const check = () => {
      const foot = footRef.current;
      setSqueezed(footSqueezesRows(root.clientHeight, foot ? foot.offsetHeight : 0));
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(root);
    if (footRef.current) ro.observe(footRef.current);
    return () => ro.disconnect();
  }, [live, hasFoot, footInList]);

  if (!live) return <WidgetState kind="offline" hint="Connect to the robot, or replay a recording, to see the readouts." />;
  if (!rows.length) return <WidgetState kind="unbound" title="No rows yet" hint="Add rows in the settings of this card." action={openSettings ? { label: 'Open settings', onClick: openSettings, icon: 'gear' } : null} />;

  const unresolved = rows.filter((r) => r.state === 'unresolved');
  const shownRows = rows.filter((r) => r.state !== 'unresolved');
  const showHow = () => setHelpOpen(true);
  // The help dialog filtered to this card; Choose topic opens this card's settings.
  const dialog = helpOpen && (
    <SlotHelpDialog
      helps={rowsHelp(unresolved)}
      onClose={() => setHelpOpen(false)}
      onChooseTopic={
        openSettings
          ? () => {
              setHelpOpen(false);
              openSettings();
            }
          : undefined
      }
    />
  );

  if (!shownRows.length)
    return (
      <>
        <WidgetState
          kind="empty"
          title="No readouts yet"
          hint={`This robot does not send these rows yet: ${listText(unresolved.map((r) => r.item.label || 'Unnamed'))}.`}
          action={{ label: 'Show me how', onClick: showHow, icon: 'help' }}
        />
        {dialog}
      </>
    );

  const notSent = unresolved.map((r) => r.item.label || 'Unnamed').join(', ');
  const foot = unresolved.length > 0 && (
    <div className="rdout-foot" ref={footRef}>
      <span className="rdout-foot-text" title={`Not sent: ${notSent}`} data-audit-allow-truncate>
        Not sent: {notSent}
      </span>
      {/* A setup helper: none while the layout is locked (run mode); the Not sent line stays. */}
      {editing && (
        <button type="button" className="btn small ghost rstat-link" onClick={showHow}>
          <StateIcon name="help" size={14} />
          Show me how
        </button>
      )}
    </div>
  );
  return (
    <div className="rdout" ref={rootRef}>
      {/* The rows scroll when the card is shorter than they are; the region takes the focus, so a keyboard can scroll
          it too. */}
      <div className="rdout-scroll" tabIndex={0} role="group" aria-label="Readouts">
        <dl className="rdout-rows">
          {shownRows.map((r) => (
            <div key={r.i} className={lookOf(r.item) === 'under' ? 'rdout-row rdout-under' : 'rdout-row'}>
              <dt className="rdout-label">{r.item.label || 'Unnamed'}</dt>
              <dd className="rdout-dd">
                <ReadoutValue row={r} />
              </dd>
            </div>
          ))}
        </dl>
        {footInList && foot}
      </div>
      {!footInList && foot}
      {dialog}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ settings

const FORMAT_OPTIONS: { value: ReadoutFormat; label: string }[] = [
  { value: 'number', label: 'Number' },
  { value: 'bool', label: 'Yes or no' },
  { value: 'text', label: 'Text' },
  { value: 'pose', label: 'Position' },
];

const LOOK_OPTIONS: { value: ReadoutLook; label: string }[] = [
  { value: 'beside', label: 'Beside the label' },
  { value: 'under', label: 'Under the label' },
];

const TYPES_OF: Record<ReadoutFormat, ('double' | 'boolean' | 'string' | 'double[]')[] | undefined> = {
  number: ['double', 'double[]'],
  bool: ['boolean', 'double'],
  text: ['string'],
  pose: ['double[]'],
};

function ReadoutsSettings({ config, setConfig }: WidgetSettingsProps<ReadoutsConfig>) {
  const topics = useRobot((s) => s.topics);
  const items = readItems(config);
  const binds = bindsByRow(config);
  // What each bind resolves to right now: a bound row whose topic is '' or still that topic is automatic.
  const resolved = useMemo(() => resolveRoles({ topics }, readRoles(config as unknown as Record<string, unknown>)), [config, topics]);
  const isAuto = (i: number): boolean => {
    const b = binds.get(i);
    if (!b) return false;
    const t = items[i]?.topic ?? '';
    if (!t) return true;
    const r = resolved.get(b.key);
    return !!r && r.value === t;
  };

  const setItem = (i: number, patch: Partial<ReadoutItem>) => setConfig({ items: items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  /**
   * A new topic for a row.  fromPose and its units 'rad' (set when a heading row fell back to the robot's pose) belong
   * to the found pose, so they go: a chosen topic must not be read as a pose's heading, and the card showed degrees.
   */
  const setTopic = (i: number, topic: string) =>
    setConfig({
      items: items.map((it, j) => {
        if (j !== i) return it;
        const next: ReadoutItem = { ...it, topic };
        if (it.fromPose) {
          delete next.fromPose;
          if (it.units === 'rad') next.units = 'deg';
        }
        return next;
      }),
    });

  /**
   * Reorders or removes rows: `order[n]` is the old index of the row now at n.  Binds follow their rows.  A row that is
   * automatic goes back to empty (so its found topic is never saved), and a bound row the user took over loses its bind.
   */
  const reorder = (order: number[]) => {
    const roles = (config.roles ?? []).filter((b) => {
      const i = indexOfKey(b?.key);
      return i < 0 || isAuto(i);
    });
    const next = order.map((old) => {
      const it = items[old];
      if (!isAuto(old)) return it;
      const auto: ReadoutItem = { ...it, topic: '' };
      delete auto.fromPose;
      return auto;
    });
    setConfig({ items: next, roles: remapRoles(roles, order) });
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const order = items.map((_, k) => k);
    [order[i], order[j]] = [order[j], order[i]];
    reorder(order);
  };
  const remove = (i: number) => reorder(items.map((_, k) => k).filter((k) => k !== i));

  return (
    <>
      <Field label="Rows" group hint="Automatic rows find their data by its role, so they work on any robot. Choose a topic to pin a row to it.">
        <div className="rdout-edit-list">
          {items.length === 0 && <p className="hint">No rows yet. Add one below.</p>}
          {items.map((it, i) => {
            const bound = binds.has(i);
            const auto = isAuto(i);
            const name = it.label || `Row ${i + 1}`;
            return (
              <div key={i} className="rdout-edit" role="group" aria-label={name}>
                <div className="rdout-edit-head">
                  <strong className="rdout-edit-name" title={name} data-audit-allow-truncate>
                    {name}
                  </strong>
                  {auto && <span className="chip">Automatic</span>}
                  <span className="rdout-edit-tools">
                    <button type="button" className="btn small icon ghost" aria-label={`Move ${name} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      ↑
                    </button>
                    <button type="button" className="btn small icon ghost" aria-label={`Move ${name} down`} title="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                      ↓
                    </button>
                    <button type="button" className="btn small icon ghost" aria-label={`Remove ${name}`} title="Remove" onClick={() => remove(i)}>
                      ✕
                    </button>
                  </span>
                </div>
                <FieldGrid>
                  <Field label="Label">
                    <input className="input" value={it.label} placeholder="Label" onChange={(e) => setItem(i, { label: e.target.value })} />
                  </Field>
                  <Field label="Shows as" group>
                    <Seg label={`${name} shows as`} value={it.format} options={FORMAT_OPTIONS} onChange={(format) => setItem(i, { format })} />
                  </Field>
                </FieldGrid>
                <Field
                  label="Topic"
                  hint={bound ? (auto ? 'Automatic: found by its role on any robot.' : 'Your choice. Automatic finds the data by its role.') : undefined}
                >
                  <div className="rdout-edit-topic">
                    <TopicPicker
                      value={it.topic}
                      onChange={(topic) => setTopic(i, topic.trim())}
                      types={TYPES_OF[it.format]}
                      placeholder={bound ? 'Automatic' : 'Topic name, such as Drive/Heading'}
                      ariaLabel={`${name} topic`}
                    />
                    {bound && it.topic && !auto && (
                      <button type="button" className="btn small" onClick={() => setTopic(i, '')}>
                        Automatic
                      </button>
                    )}
                  </div>
                </Field>
                {it.format === 'bool' ? (
                  <FieldGrid>
                    <Field label="Word for yes">
                      <input className="input" value={it.trueText ?? ''} placeholder="Yes" onChange={(e) => setItem(i, { trueText: e.target.value || undefined })} />
                    </Field>
                    <Field label="Word for no">
                      <input className="input" value={it.falseText ?? ''} placeholder="No" onChange={(e) => setItem(i, { falseText: e.target.value || undefined })} />
                    </Field>
                  </FieldGrid>
                ) : it.format !== 'text' ? (
                  <FieldGrid>
                    <Field label="Units">
                      <input className="input" value={it.units ?? ''} placeholder={it.format === 'pose' ? 'in' : 'None'} onChange={(e) => setItem(i, { units: e.target.value || undefined })} />
                    </Field>
                    <Field label="Decimals">
                      <NumberInput
                        min={0}
                        max={6}
                        value={it.precision}
                        placeholder="Automatic"
                        onChange={(n) => setItem(i, { precision: n == null ? undefined : Math.max(0, Math.min(6, Math.round(n))) })}
                      />
                    </Field>
                  </FieldGrid>
                ) : null}
                <Field label="Look" group>
                  <Seg label={`${name} look`} value={lookOf(it)} options={LOOK_OPTIONS} onChange={(look) => setItem(i, { look: look === 'under' ? 'under' : undefined })} />
                </Field>
              </div>
            );
          })}
        </div>
      </Field>
      <button type="button" className="btn small" onClick={() => setConfig({ items: [...items, { label: `Row ${items.length + 1}`, topic: '', format: 'number' }] })}>
        Add a row
      </button>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ definition

export const readouts: WidgetDefinition<ReadoutsConfig> = {
  type: 'readouts',
  name: 'Readouts',
  category: 'Values',
  description: 'A short list of labeled values: numbers, yes or no, text, and positions. Rows can find their data by role on any robot.',
  icon: 'list',
  defaultSize: { w: 3, h: 4 },
  minSize: { w: 3, h: 2 },
  defaultConfig: (t) => (t ? { items: [itemFor(t)] } : readoutsDefaults()),
  fit: (t) => (t.type === 'double' || t.type === 'boolean' || t.type === 'string' || t.kind === 'pose' ? 1 : 0),
  acceptTopic: (config, t) => {
    const items = readItems(config);
    if (items.some((it) => it.topic === t.name)) return null;
    if (!(t.type === 'double' || t.type === 'boolean' || t.type === 'string' || t.kind === 'pose')) return null;
    return { ...config, items: [...items, itemFor(t)] };
  },
  topicsOf: (c) => readItems(c).map((it) => it.topic).filter(Boolean),
  component: ReadoutsWidget,
  settings: ReadoutsSettings,
};
