// Robot inputs ('input-group'): the robot's buttons, toggles, and numbers in one scrolling
// card, plus setpoint tunables as sliders.  Buttons sit in a wrapping grid (RobotButton), toggles are switches, and
// numbers are slider rows when a range is known (RangeSlider, resolveSliderRange) or a number input otherwise.  It finds
// its rows by topic kind (every writable button / toggle / number topic, optionally of one group), from a list the user
// chose, or from rows the user pinned (`items`, which replace the automatic list).  The default tabs use it as
// "Robot buttons" and "Commands" (kinds ['button']) and "Setpoints" (kinds ['number'] with tunableRoles ['setpoint']).
// Layout uses the shared classes (sp- kit, .btn, .input, .chip, .switch, bw-slider) and inline sizes only.
import { useEffect, useMemo, useState } from 'react';
import type { TopicInfo, TunableField } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useCompetitionOff, useRobotLive } from '../../robot/selectors';
import { useElementSize } from '../../lib/canvas';
import { formatNumber } from '../../lib/format';
import { listText, plural } from '../../lib/text';
import { Switch } from '../../components/Switch';
import { notify } from '../../components/toast';
import { TopicListInput } from '../../components/pickers';
import { tunableTitle, unitsOf } from '../../components/tunables/tunableMeta';
import { scalarParser } from '../../components/tunables/values';
import { RangeSlider, RobotButton, resolveSliderRange, type SliderRange } from '../basic/inputs';
import { Check, Field, MissingState, WidgetState, lockedReason, shortName, useAliasAction, useBinding, useEnterEscHint, useOpModeSeen, type Binding } from '../basic/common';
import '../../components/panelKit.css';

// ------------------------------------------------------------------------------------------------ config and rows

export type InputKind = 'button' | 'toggle' | 'number';
export const INPUT_KINDS: readonly InputKind[] = ['button', 'toggle', 'number'];

/** A row the user pinned: a topic, with an optional label and slider range. */
export interface InputGroupItem {
  topic: string;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
}

export interface InputGroupConfig {
  /** Which topic kinds the automatic list shows. */
  kinds: InputKind[];
  /** null = every writable topic of those kinds (in name order); a list = exactly these topics, in this order. */
  topics: string[] | null;
  /** The automatic list keeps only topics whose meta.group or first name folder is this (any case). */
  group?: string;
  /** Tunables with one of these roles (declared, finite min and max, not read-only) are added as slider rows. */
  tunableRoles?: string[];
  /** Rows the user pinned (role binds may target items.N.topic); when present they replace the automatic list. */
  items?: InputGroupItem[];
}

export type InputRow =
  | { kind: 'button'; key: string; topic: string; label: string }
  | { kind: 'toggle'; key: string; topic: string; label: string }
  | { kind: 'number'; key: string; topic: string; label: string; units: string; range: SliderRange | null; step: number }
  | { kind: 'tunable'; key: string; id: string; label: string; units: string; range: SliderRange }
  | { kind: 'missing'; key: string; topic: string; label: string; reason: 'unpublished' | 'notInput' };

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The input kind of a topic: its declared kind, else a writable boolean is a toggle and a writable double a number. */
export function inputKindOf(t: TopicInfo | undefined): InputKind | null {
  if (!t) return null;
  if (t.kind === 'button' || t.kind === 'toggle' || t.kind === 'number') return t.kind;
  if (t.kind && t.kind !== 'value') return null;
  if (t.writable && t.type === 'boolean') return 'toggle';
  if (t.writable && t.type === 'double') return 'number';
  return null;
}

/** true when a topic belongs to `group`: its meta.group or its first name folder, compared without case. */
export function inGroup(t: TopicInfo, group: string | undefined): boolean {
  const g = (group ?? '').trim().toLowerCase();
  if (!g) return true;
  const meta = typeof t.meta?.group === 'string' ? t.meta.group.toLowerCase() : '';
  const folder = t.name.includes('/') ? t.name.split('/')[0].toLowerCase() : '';
  return meta === g || folder === g;
}

/** The label of a topic row: the pinned label, else meta.label, else the leaf of the name. */
function topicLabel(t: TopicInfo | undefined, name: string, label?: string): string {
  const pinned = label?.trim();
  if (pinned) return pinned;
  const meta = typeof t?.meta?.label === 'string' ? t.meta.label.trim() : '';
  return meta || shortName(name) || name;
}

function topicRow(name: string, t: TopicInfo | undefined, item: InputGroupItem | undefined): InputRow {
  const label = topicLabel(t, name, item?.label);
  if (!t) return { kind: 'missing', key: `m:${name}`, topic: name, label, reason: 'unpublished' };
  const kind = inputKindOf(t);
  if (!kind) return { kind: 'missing', key: `m:${name}`, topic: name, label, reason: 'notInput' };
  if (kind === 'button') return { kind, key: `button:${name}`, topic: name, label };
  if (kind === 'toggle') return { kind, key: `toggle:${name}`, topic: name, label };
  const range = resolveSliderRange(item, undefined, t.meta);
  const step = [item?.step, t.meta?.step].find((s): s is number => finite(s) && s > 0) ?? 1;
  const units = typeof t.meta?.units === 'string' ? t.meta.units.trim() : '';
  return { kind: 'number', key: `number:${name}`, topic: name, label, units, range, step };
}

/** Setpoint-style tunables: role in `roles`, declared, a finite range with max above min, writable; sorted by id. */
export function tunableRows(byId: Record<string, TunableField>, roles: readonly string[] | undefined): InputRow[] {
  if (!roles || !roles.length) return [];
  return Object.values(byId)
    .filter((f) => f && !f.readOnly && f.declared === true && typeof f.role === 'string' && roles.includes(f.role))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((f): InputRow[] => {
      const range = resolveSliderRange(undefined, f);
      return range ? [{ kind: 'tunable', key: `t:${f.id}`, id: f.id, label: tunableTitle(f), units: unitsOf(f), range }] : [];
    });
}

const ORDER: Record<InputRow['kind'], number> = { button: 0, toggle: 1, number: 2, tunable: 3, missing: 4 };

/**
 * The rows of a Robot inputs card, buttons first, then toggles, numbers, tunables, and topics it cannot show; each
 * kind keeps its own order (pinned or listed order, else names A to Z, tunables by id).
 * - `items` (non-empty): exactly those rows (an item whose topic is still '' is skipped: its role bind is unresolved).
 * - `topics` (a list): exactly those topics, plus the `tunableRoles` tunables.
 * - else every writable topic whose kind is in `kinds`, in `group` when set, plus the `tunableRoles` tunables.
 */
export function inputGroupRows(config: Partial<InputGroupConfig>, topics: Record<string, TopicInfo>, tunables: Record<string, TunableField> = {}): InputRow[] {
  let rows: InputRow[];
  if (Array.isArray(config.items) && config.items.length) {
    const seen = new Set<string>();
    rows = [];
    for (const it of config.items) {
      if (!it || !it.topic || seen.has(it.topic)) continue;
      seen.add(it.topic);
      rows.push(topicRow(it.topic, topics[it.topic], it));
    }
  } else {
    if (Array.isArray(config.topics) && config.topics.length) {
      rows = [...new Set(config.topics.filter(Boolean))].map((n) => topicRow(n, topics[n], undefined));
    } else {
      const kinds = new Set(Array.isArray(config.kinds) ? config.kinds : INPUT_KINDS);
      rows = Object.values(topics)
        .filter((t) => t && t.writable && kinds.has(inputKindOf(t) as InputKind) && inGroup(t, config.group))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        .map((t) => topicRow(t.name, t, undefined));
    }
    rows.push(...tunableRows(tunables, config.tunableRoles));
  }
  disambiguate(rows, topics);
  // A stable sort by kind keeps each kind's own order.
  return rows.map((r, i) => ({ r, i })).sort((a, b) => ORDER[a.r.kind] - ORDER[b.r.kind] || a.i - b.i).map((x) => x.r);
}

/**
 * Two topic rows with the same automatic label (the leaf, like kP in two groups) get their group in front ("Shooter
 * kP"): meta.group, else the folder above the leaf.  Pinned labels and meta.label stay as they are.
 */
function disambiguate(rows: InputRow[], topics: Record<string, TopicInfo>): void {
  const auto = rows.filter((r): r is Exclude<InputRow, { kind: 'tunable' }> => r.kind !== 'tunable' && r.label === shortName(r.topic));
  const count = new Map<string, number>();
  for (const r of auto) count.set(r.label, (count.get(r.label) ?? 0) + 1);
  for (const r of auto) {
    if ((count.get(r.label) ?? 0) < 2) continue;
    const meta = topics[r.topic]?.meta?.group;
    const parts = r.topic.split('/');
    const prefix = (typeof meta === 'string' && meta.trim()) || (parts.length > 1 ? parts[parts.length - 2] : '');
    if (prefix) r.label = `${prefix} ${r.label}`;
  }
}

/** What the card holds, for its empty state: buttons, sliders, toggles, or inputs in general. */
export function emptyCopy(config: Partial<InputGroupConfig>, opModeSeen: boolean): { title: string; hint: string } {
  const kinds = new Set(Array.isArray(config.kinds) && config.kinds.length ? config.kinds : INPUT_KINDS);
  const sliders = !!config.tunableRoles?.length;
  const buttons = kinds.has('button');
  const toggles = kinds.has('toggle');
  const numbers = kinds.has('number') || sliders;
  const later = opModeSeen ? '' : ' Many robots create them only while an OpMode runs, so INIT one first.';
  // The Setup tab's "Robot buttons" card shows buttons and toggles, and is named after the buttons.
  if (buttons && !numbers)
    return {
      title: 'No buttons from the robot yet',
      hint: toggles
        ? `Buttons and switches show here when the robot code makes them, like Kinetic.button("Reset heading") or Kinetic.toggle("Slow mode", false).${later}`
        : `Buttons show here when the robot code makes one, like Kinetic.button("Reset heading").${later}`,
    };
  if (toggles && !numbers)
    return { title: 'No toggles from the robot yet', hint: `Switches show here when the robot code makes one, like Kinetic.toggle("Slow mode", false).${later}` };
  if (!buttons && !toggles)
    return {
      title: 'No sliders from the robot yet',
      hint: sliders
        ? `Sliders show here for Kinetic.number("Arm/Target", 0, 0, 90, 1), or for a constant with @KineticTunable(min = 0, max = 90).${later}`
        : `Sliders show here for Kinetic.number("Arm/Target", 0, 0, 90, 1).${later}`,
    };
  return { title: 'No inputs from the robot yet', hint: `Buttons, toggles, and numbers show here when the robot code makes them with Kinetic.button, Kinetic.toggle, or Kinetic.number.${later}` };
}

/**
 * The offline hint, built from what the card holds (Oxford comma): "Connect to the robot to use its buttons." for
 * Commands, "... its sliders." for Setpoints, "... its buttons and toggles." for Setup's Robot buttons, and all three
 * for a card that shows every kind.  Numbers are named sliders, as the card draws a number with a range.
 */
export function offlineHint(config: Partial<InputGroupConfig>): string {
  const kinds = new Set(Array.isArray(config.kinds) && config.kinds.length ? config.kinds : INPUT_KINDS);
  const words: string[] = [];
  if (kinds.has('button')) words.push('buttons');
  if (kinds.has('toggle')) words.push('toggles');
  if (kinds.has('number') || config.tunableRoles?.length) words.push('sliders');
  // kinds this version does not know (a damaged save) name nothing: say all three rather than "its ."
  return `Connect to the robot to use its ${listText(words.length ? words : ['buttons', 'toggles', 'sliders'])}.`;
}

// ------------------------------------------------------------------------------------------------ rows

const ROW_GAP = 12;
const COLUMN_GAP = 20;
const BUTTON_H = 40;
const SLIDER_H = 40;

/** The row's name, cut with an ellipsis when narrow (the full name is in the tooltip); the units after it stay whole (left out when the name ends with them). */
function RowLabel({ label, title, units, chip }: { label: string; title: string; units?: string; chip?: string }) {
  return (
    <div className="row" style={{ gap: 6, minWidth: 0, flexWrap: 'nowrap', alignItems: 'center' }}>
      <span className="sp-ellipsis" style={{ fontWeight: 600, flex: '0 1 auto' }} title={title} data-audit-allow-truncate>
        {label}
      </span>
      {units && !label.toLowerCase().endsWith(` ${units.toLowerCase()}`) ? (
        <span className="muted" style={{ fontWeight: 400, flex: 'none', marginLeft: -2 }}>
          ({units})
        </span>
      ) : null}
      {chip && (
        <span className="chip" style={{ flex: 'none' }}>
          {chip}
        </span>
      )}
    </div>
  );
}

function ButtonCell({ row, connected }: { row: Extract<InputRow, { kind: 'button' }>; connected: boolean }) {
  const info = useRobot((s) => s.topics[row.topic]);
  const writable = connected && !!info?.writable;
  const reason = !connected ? 'Connect to the robot to press it.' : !writable ? 'The robot does not accept presses on this topic.' : '';
  return (
    <RobotButton
      topic={row.topic}
      text={row.label}
      disabled={!writable}
      reason={reason}
      title={`Press ${row.label} (${row.topic})`}
      allowTruncate
      style={{ height: BUTTON_H, fontSize: 13, padding: '4px 10px' }}
    />
  );
}

function ToggleRow({ row, half }: { row: Extract<InputRow, { kind: 'toggle' }>; half: boolean }) {
  const binding: Binding = { kind: 'topic', name: row.topic };
  const b = useBinding(binding);
  const [busy, setBusy] = useState(false);
  const on = b.value === true;
  const locked = lockedReason(b);
  return (
    <div className="row" style={{ gap: 8, minHeight: 32, flexWrap: 'nowrap', justifyContent: 'space-between', alignItems: 'center' }}>
      <RowLabel label={row.label} title={row.topic} />
      <Switch
        big={!half}
        checked={on}
        disabled={!b.writable || busy}
        title={locked || undefined}
        ariaLabel={row.label}
        onChange={async (v) => {
          setBusy(true);
          await b.set(v);
          setBusy(false);
        }}
        label={<span style={{ minWidth: '2em', display: 'inline-block' }}>{on ? 'On' : 'Off'}</span>}
      />
    </div>
  );
}

/** A number input for a row without a range: Enter sends, Esc clears the draft (and stops the robot), the arrow keys step. */
function NumberField({ binding, label, step }: { binding: Binding; label: string; step: number }) {
  const b = useBinding(binding);
  const value = typeof b.value === 'number' ? b.value : NaN;
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const keys = useEnterEscHint();
  useEffect(() => {
    if (!editing) setText(Number.isFinite(value) ? String(value) : '');
  }, [value, editing]);
  const commit = async (v: number) => {
    setBusy(true);
    const ok = await b.set(v);
    setBusy(false);
    if (ok) setEditing(false);
  };
  /** Sends what is typed, or says why it cannot be sent (a whole-number tunable takes no 1.5). */
  const enter = () => {
    const p = scalarParser(b.tunable?.type ?? 'double')(text);
    if (p.ok) void commit(p.value as number);
    else notify(p.error || 'Type a number', 'warn');
  };
  const stepped = (dir: 1 | -1) => parseFloat((value + dir * step).toPrecision(12));
  const locked = lockedReason(b);
  return (
    <input
      className={`input small mono ${busy ? 'busy' : ''}`}
      style={{ width: 104, flex: 'none', textAlign: 'right' }}
      value={text}
      disabled={!b.writable}
      inputMode="decimal"
      aria-label={label}
      title={locked || `Step ${formatNumber(step)}: ${keys.text}, arrow keys step`}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        setText(Number.isFinite(value) ? String(value) : '');
      }}
      onChange={(e) => {
        // Typing again after Enter: keep the text while the robot's value changes.
        setEditing(true);
        setText(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') enter();
        if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && Number.isFinite(value)) {
          e.preventDefault();
          void commit(stepped(e.key === 'ArrowUp' ? 1 : -1));
        }
      }}
    />
  );
}

/** A slider row: the name on top, then the value between the range's ends over the track. */
function SliderBody({ binding, label, range, width }: { binding: Binding; label: string; range: SliderRange; width: number }) {
  const b = useBinding(binding);
  return (
    <div style={{ height: SLIDER_H, position: 'relative', minWidth: 0 }}>
      <RangeSlider
        {...range}
        value={typeof b.value === 'number' ? b.value : NaN}
        width={width}
        height={SLIDER_H}
        label={label}
        disabled={!b.writable}
        locked={lockedReason(b)}
        set={(v, drag) => b.set(v, drag)}
      />
    </div>
  );
}

function NumberRow({ row, width }: { row: Extract<InputRow, { kind: 'number' }>; width: number }) {
  const binding: Binding = { kind: 'topic', name: row.topic };
  if (!row.range)
    return (
      <div className="row" style={{ gap: 8, minHeight: 32, flexWrap: 'nowrap', justifyContent: 'space-between', alignItems: 'center' }}>
        <RowLabel label={row.label} title={row.topic} units={row.units} />
        <NumberField binding={binding} label={row.label} step={row.step} />
      </div>
    );
  return (
    <div className="col" style={{ gap: 2, minWidth: 0 }}>
      <RowLabel label={row.label} title={row.topic} units={row.units} />
      <SliderBody binding={binding} label={row.label} range={row.range} width={width} />
    </div>
  );
}

function TunableRow({ row, width, half }: { row: Extract<InputRow, { kind: 'tunable' }>; width: number; half: boolean }) {
  return (
    <div className="col" style={{ gap: 2, minWidth: 0 }}>
      <RowLabel label={row.label} title={row.id} units={row.units} chip={half ? undefined : 'Tunable'} />
      <SliderBody binding={{ kind: 'tunable', id: row.id }} label={row.label} range={row.range} width={width} />
    </div>
  );
}

function MissingRow({ row, listed }: { row: Extract<InputRow, { kind: 'missing' }>; listed: boolean }) {
  const alias = useAliasAction(row.reason === 'notInput' ? undefined : row.topic, true);
  if (row.reason === 'notInput')
    return (
      <WidgetState
        kind="missing"
        compact
        title={`${row.label} isn't a robot input`}
        hint={`${row.topic} is not a button, toggle, or number the robot accepts. Change this card's topics in its settings.`}
        action={null}
      />
    );
  if (!listed) return <WidgetState kind="waiting" compact title={`Looking for ${row.label}`} hint={`Connected. Waiting for ${row.topic}.`} action={null} />;
  return <MissingState topic={row.topic} name={row.label} writable row compact action={alias} />;
}

/** The longest text that shows whole in half a card: a name beside a switch, and a name with its units over a slider. */
const HALF_TEXT = { toggle: 16, slider: 27 };

/**
 * How many columns the rows under the buttons take: two on a wide card with more than a few rows and short names, so
 * they all show, else one.
 */
export function rowColumns(rows: readonly InputRow[], width: number): 1 | 2 {
  const short = rows.every((r) => {
    if (r.kind === 'toggle') return r.label.length <= HALF_TEXT.toggle;
    if (r.kind === 'missing' || r.kind === 'button') return false;
    return r.label.length + (r.units ? r.units.length + 3 : 0) <= HALF_TEXT.slider;
  });
  return width >= 380 && rows.length > 4 && short ? 2 : 1;
}

function InputList({ rows, connected, listed }: { rows: InputRow[]; connected: boolean; listed: boolean }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const width = Math.max(10, Math.round(size.width));
  const buttons = rows.filter((r): r is Extract<InputRow, { kind: 'button' }> => r.kind === 'button');
  const rest = rows.filter((r) => r.kind !== 'button');
  const columns = rowColumns(rest, width);
  const rowWidth = columns === 2 ? Math.floor((width - COLUMN_GAP) / 2) : width;
  return (
    <div className="sp-bleed">
      <div ref={ref} className="sp-col" style={{ gap: ROW_GAP }}>
        {buttons.length > 0 && (
          <div role="group" aria-label="Robot buttons" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: ROW_GAP }}>
            {buttons.map((r) => (
              <ButtonCell key={r.key} row={r} connected={connected} />
            ))}
          </div>
        )}
        {rest.length > 0 && (
          // Switches: each column is as wide as its names need.  Sliders: equal columns, since a slider takes its width as a number.
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, ${rest.every((r) => r.kind === 'toggle') ? 'minmax(0, auto)' : 'minmax(0, 1fr)'})`, gap: `${ROW_GAP}px ${COLUMN_GAP}px` }}>
            {rest.map((r) =>
              r.kind === 'toggle' ? (
                <ToggleRow key={r.key} row={r} half={columns === 2} />
              ) : r.kind === 'number' ? (
                <NumberRow key={r.key} row={r} width={rowWidth} />
              ) : r.kind === 'tunable' ? (
                <TunableRow key={r.key} row={r} width={rowWidth} half={columns === 2} />
              ) : r.kind === 'missing' ? (
                <MissingRow key={r.key} row={r} listed={listed} />
              ) : null,
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ widget

function InputGroupWidget({ config }: WidgetProps<InputGroupConfig>) {
  const competition = useCompetitionOff();
  const live = useRobotLive();
  const connected = useRobot((s) => s.status === 'connected');
  const listed = useRobot((s) => s.topicsListed);
  const topics = useRobot((s) => s.topics);
  const tunables = useRobot((s) => s.tunableById);
  const opModeSeen = useOpModeSeen();
  const rows = useMemo(() => inputGroupRows(config, topics, tunables), [config, topics, tunables]);
  if (competition)
    return (
      <WidgetState
        kind="offline"
        title="Competition mode is on"
        hint="Robot inputs are off while competition mode is on. Turn it off in Settings > Network to practice."
        action={null}
      />
    );
  if (!live) return <WidgetState kind="offline" hint={offlineHint(config)} />;
  const found = rows.filter((r) => r.kind !== 'missing');
  if (!found.length && !listed) return <WidgetState kind="waiting" title="Looking for robot inputs" hint="Connected. Waiting for the robot's list of topics." />;
  if (!rows.length) {
    const copy = emptyCopy(config, opModeSeen);
    return <WidgetState kind="empty" icon={copy.title === 'No sliders from the robot yet' ? 'sliders' : 'list'} title={copy.title} hint={copy.hint} action={null} />;
  }
  return <InputList rows={rows} connected={connected} listed={listed} />;
}

// ------------------------------------------------------------------------------------------------ settings

const KIND_LABEL: Record<InputKind, string> = { button: 'Buttons', toggle: 'Toggles', number: 'Numbers' };

function InputGroupSettings({ config, setConfig }: WidgetSettingsProps<InputGroupConfig>) {
  const kinds = Array.isArray(config.kinds) ? config.kinds : [...INPUT_KINDS];
  const pinned = Array.isArray(config.items) ? config.items.filter((i) => i && i.topic).length : 0;
  const setKind = (k: InputKind, on: boolean) => setConfig({ kinds: INPUT_KINDS.filter((x) => (x === k ? on : kinds.includes(x))) });
  const tunablesOn = !!config.tunableRoles?.includes('setpoint');
  return (
    <>
      {pinned > 0 && (
        <Field label="Pinned rows" group hint="Pinned rows replace the automatic list below.">
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <span>{plural(pinned, 'pinned row')}</span>
            <button type="button" className="btn small" onClick={() => setConfig({ items: undefined })}>
              Use the automatic list
            </button>
          </div>
        </Field>
      )}
      <Field label="Shows" group hint="The buttons, switches, and sliders that your robot code adds.">
        <div className="row" style={{ gap: 16 }}>
          {INPUT_KINDS.map((k) => (
            <Check key={k} checked={kinds.includes(k)} onChange={(on) => setKind(k, on)}>
              {KIND_LABEL[k]}
            </Check>
          ))}
        </div>
      </Field>
      <Check checked={tunablesOn} onChange={(on) => setConfig({ tunableRoles: on ? ['setpoint'] : undefined })}>
        Add setpoint tunables as sliders (declared with a minimum and maximum)
      </Check>
      <Field label="Group" hint="Show only one group, for example Arm. Leave empty to show all.">
        <input className="input" value={config.group ?? ''} placeholder="Every group" onChange={(e) => setConfig({ group: e.target.value || undefined })} />
      </Field>
      <Field label="Topics" group hint="Choose topics to show only those, in this order.">
        <TopicListInput
          value={config.topics}
          onChange={(topics) => setConfig({ topics })}
          autoText="Automatic: every topic of the kinds above"
          filter={(t) => t.writable && !!inputKindOf(t)}
        />
      </Field>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ definition

export const inputGroup: WidgetDefinition<InputGroupConfig> = {
  type: 'input-group',
  name: 'Robot inputs',
  category: 'Inputs',
  description: "The robot's buttons, toggles, and numbers in one card: press, flip, or slide them. Setpoint tunables can join as sliders.",
  icon: 'sliders',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
  defaultConfig: (t) => ({ kinds: [...INPUT_KINDS], topics: t && t.writable && inputKindOf(t) ? [t.name] : null }),
  fit: (t) => (t.writable && inputKindOf(t) ? 2 : 0),
  // A dropped input joins a chosen list; the automatic list already has every input.
  acceptTopic: (config, t) => {
    if (!Array.isArray(config.topics) || !config.topics.length || !t.writable || !inputKindOf(t) || config.topics.includes(t.name)) return null;
    return { ...config, topics: [...config.topics, t.name] };
  },
  topicsOf: (c) => [...(Array.isArray(c.items) ? c.items.map((i) => i?.topic) : []), ...(Array.isArray(c.topics) ? c.topics : [])].filter((n): n is string => !!n),
  component: InputGroupWidget,
  settings: InputGroupSettings,
};
