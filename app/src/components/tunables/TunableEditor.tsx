// Per-type inline editor for one tunable field (used by the Tunables page and the dashboard "tunable" widget).
//   <TunableEditor field={field} />            commits with useRobot.getState().tune(field.id, value)
//   <TunableEditor field={field} unitHint="s" />  a unit read from the name, shown after a number that sends no units
// Numbers: typed entry (Enter / leaving the box commits, Esc cancels) and step buttons (Shift = x10, Alt = /10).
// Booleans: switch.  Strings / chars: text box.  Enums: dropdown.  1-D arrays: one box per element (+ / x; a field with
// fixedLength offers neither and says "Fixed length: N values" instead).
// double[][] / int[][]: editable table with add / remove row.  Read-only fields are grayed out with the reason.
// `compact` (dashboard widget): shorter controls that fill the width of a 12 px padded card.
// @KineticTunable metadata (tunableMeta.ts): a declared step drives the step buttons, a declared range clamps them and
// refuses a typed value outside it before anything is sent, units follow the number, and a declared field with both
// bounds gets a range slider in the full editor.  The editor is locked (with the reason) while the robot code locks
// live tuning, and while an OpMode runs for a field declared with whileRunning = false.
// TunableSourceBadge and TunableSourceNote: where the field was found (Kinetic, FTC Dashboard @Config, or Panels
// @Configurable), in words, and the note on a field that FTC Dashboard can change too.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { LIVE_TUNING_TOPIC, type TopicInfo, type TunableField } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { Switch } from '../Switch';
import { notify, notifyError } from '../toast';
import { restartAnimation } from '../../lib/dom';
import {
  INT_RANGE,
  INT_TYPES,
  NUMERIC_TYPES,
  cleanNumber,
  defaultElement,
  numText,
  scalarFormat,
  scalarParser,
  stepFor,
  tunableArrayDepth,
  tunableElementType,
  tunableValuesEqual,
  type Parsed,
} from './values';
import {
  clampToRange,
  declaredStep,
  LOCK_REASON,
  liveTuningLocked,
  rangeError,
  SOURCE_HINT,
  SOURCE_LABEL,
  sliderRange,
  sourceNote,
  tunableLockReason,
  tunableSource,
  tunableRange,
  tunableTitle,
  unitsOf,
  valueWithUnits,
} from './tunableMeta';
import { LINE_ICONS, LineIcon } from '../LineIcon';
import './tunables.css';

export { formatTunableValue, tunableArrayDepth, tunableElementType, tunableValuesEqual } from './values';

// ------------------------------------------------------------------------------------------------ lock state

/** true while the robot code locks live tuning (Kinetic.liveTuning(false)); the robot then refuses every change. */
export function useLiveTuningLocked(): boolean {
  const topic = useRobot((s) => s.values[LIVE_TUNING_TOPIC]);
  const hello = useRobot((s) => s.hello?.features.liveTuning);
  return liveTuningLocked(topic, hello);
}

/** Why this field cannot be changed right now (live-tuning lock, or whileRunning = false while running), or null. */
export function useTunableLock(field: Pick<TunableField, 'whileRunning'>): string | null {
  const locked = useLiveTuningLocked();
  const opState = useRobot((s) => s.opModeState?.state);
  return tunableLockReason(field, opState, locked);
}

// ------------------------------------------------------------------------------------------------ commit hook

function useCommit(field: TunableField) {
  const [pending, setPending] = useState(false);
  const alive = useRef(true);
  const fieldRef = useRef(field);
  fieldRef.current = field;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const commit = async (value: unknown): Promise<boolean> => {
    const f = fieldRef.current;
    if (tunableValuesEqual(value, f.value)) return true;
    setPending(true);
    try {
      const r = await useRobot.getState().tune(f.id, value);
      if (!r.ok) {
        notify(`Could not set ${tunableTitle(f)}: ${r.error ?? 'the robot refused the value.'}`, 'err');
        return false;
      }
      return true;
    } catch (e) {
      notifyError(`Could not set ${tunableTitle(f)}`, e);
      return false;
    } finally {
      if (alive.current) setPending(false);
    }
  };
  return { pending, commit };
}

// ------------------------------------------------------------------------------------------------ draft input

interface DraftInputProps {
  value: unknown;
  parse(text: string): Parsed;
  onCommit(v: unknown): Promise<boolean>;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
  maxLength?: number;
  placeholder?: string;
  ariaLabel?: string;
}

/** Text box holding a local draft; commits on Enter or blur, Esc cancels; follows robot changes while not focused. */
function DraftInput({ value, parse, onCommit, disabled, className, style, title, maxLength, placeholder, ariaLabel }: DraftInputProps) {
  const formatted = scalarFormat(value);
  const [text, setText] = useState(formatted);
  const focused = useRef(false);
  /** The text when the box got focus: unchanged text is never sent, even if the robot's value moved on meanwhile. */
  const start = useRef(formatted);
  const cancel = useRef(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focused.current) setText(formatted);
  }, [formatted]);

  const finish = async () => {
    if (cancel.current) {
      cancel.current = false;
      setText(formatted);
      return;
    }
    if (text === start.current || text === formatted) {
      setText(formatted);
      return;
    }
    const p = parse(text);
    if (!p.ok) {
      restartAnimation(ref.current, 'tn-shake');
      if (p.error) notify(p.error, 'warn');
      setText(formatted);
      return;
    }
    setText(scalarFormat(p.value));
    if (tunableValuesEqual(p.value, value)) return;
    const ok = await onCommit(p.value);
    if (!ok && !focused.current) setText(formatted);
  };

  return (
    <input
      ref={ref}
      className={`input mono ${className ?? ''}`}
      style={style}
      value={text}
      disabled={disabled}
      title={title}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={ariaLabel}
      spellCheck={false}
      onFocus={(e) => {
        focused.current = true;
        start.current = text;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        void finish();
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// ------------------------------------------------------------------------------------------------ range check

type RangeMeta = Parameters<typeof rangeError>[0];

/** scalarParser plus the declared range: a number outside it is refused, with the reason, before anything is sent. */
function rangedParser(elType: string, meta: RangeMeta): (text: string) => Parsed {
  const base = scalarParser(elType);
  return (text) => {
    const p = base(text);
    if (p.ok && typeof p.value === 'number') {
      const err = rangeError(meta, p.value);
      if (err) return { ok: false, error: err };
    }
    return p;
  };
}

/** rangedParser for one element type of a field (the field itself, or each element of an array or table). */
function useRangedParser(field: TunableField, elType: string): (text: string) => Parsed {
  const { name, type, declared, min, max, units } = field;
  return useMemo(() => rangedParser(elType, { name, type, declared, min, max, units }), [elType, name, type, declared, min, max, units]);
}

// ------------------------------------------------------------------------------------------------ per-type editors

interface EditorProps {
  field: TunableField;
  disabled: boolean;
  compact: boolean;
  /** A unit read from the field name (tunableMeta.unitFromName), shown after the number when the robot sends none. */
  unitHint: string;
  commit(v: unknown): Promise<boolean>;
}

/** The robot has no value for the field now (its object is null), so none is shown. */
const NO_VALUE = 'No value';

function NumberEditor({ field, disabled, compact, unitHint, commit }: EditorProps) {
  const isInt = INT_TYPES.has(field.type);
  // null: the object that holds the field is not there now, so there is no number to show (Number(null) is 0).
  const value = typeof field.value === 'number' ? field.value : field.value == null ? NaN : Number(field.value);
  const title = tunableTitle(field);
  const declaredUnits = unitsOf(field);
  const units = declaredUnits || unitHint;
  // A declared step wins; an undeclared field keeps the app's step from the magnitude of its default.
  const declStep = declaredStep(field);
  const step = useMemo(() => declStep ?? stepFor(field), [declStep, field.id, field.type, field.defaultValue]);
  const parse = useRangedParser(field, field.type);
  const bump = (dir: 1 | -1, e: ReactMouseEvent) => {
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const s = isInt ? Math.max(1, Math.round(step * mult)) : step * mult;
    let next = (Number.isFinite(value) ? value : 0) + dir * s;
    next = isInt ? Math.round(next) : cleanNumber(next);
    const range = INT_RANGE[field.type];
    if (range) next = Math.min(range[1], Math.max(range[0], next));
    next = clampToRange(field, next);
    void commit(next);
  };
  const stepText = numText(isInt ? Math.max(1, Math.round(step)) : step);
  const slider = compact || field.value == null ? null : sliderRange(field);
  // The step buttons stop at a declared bound (one-sided ranges and the compact editor included).
  const bounds = tunableRange(field);
  const atMin = bounds.min !== undefined && Number.isFinite(value) && value <= bounds.min;
  const atMax = bounds.max !== undefined && Number.isFinite(value) && value >= bounds.max;
  const control = (
    <div className={`tn-num ${compact ? 'compact' : ''} ${disabled ? 'disabled' : ''}`}>
      <button
        type="button"
        className="tn-step"
        disabled={disabled || atMin}
        onClick={(e) => bump(-1, e)}
        title={atMin ? 'At the lowest allowed value' : `- ${stepText} (Shift: ×10, Alt: ÷10)`}
        aria-label={`Decrease ${title}`}
      >
        −
      </button>
      <DraftInput
        value={field.value == null ? null : value}
        placeholder={NO_VALUE}
        parse={parse}
        onCommit={commit}
        disabled={disabled}
        className={`tn-num-input ${compact ? 'compact' : ''}`}
        ariaLabel={units ? `${title} (${units})` : title}
        title={isInt ? `${field.type}: whole numbers only` : field.type}
      />
      <button
        type="button"
        className="tn-step"
        disabled={disabled || atMax}
        onClick={(e) => bump(1, e)}
        title={atMax ? 'At the highest allowed value' : `+ ${stepText} (Shift: ×10, Alt: ÷10)`}
        aria-label={`Increase ${title}`}
      >
        +
      </button>
    </div>
  );
  if (!units && !slider) return control;
  return (
    <div className={`tn-num-wrap ${compact ? 'compact' : ''}`}>
      <div className="tn-num-line">
        {control}
        {units && (
          <span className="tn-units" aria-hidden="true" title={declaredUnits ? undefined : 'Unit read from the name (the robot sends no units)'}>
            {units}
          </span>
        )}
      </div>
      {slider && (
        <RangeSlider
          min={slider.min}
          max={slider.max}
          step={slider.step}
          isInt={isInt}
          value={value}
          units={units}
          title={title}
          disabled={disabled}
          commit={commit}
        />
      )}
    </div>
  );
}

/** Slider over a declared range: follows the robot's value and commits once on release (mouse, touch, or key). */
function RangeSlider({
  min,
  max,
  step,
  isInt,
  value,
  units,
  title,
  disabled,
  commit,
}: {
  min: number;
  max: number;
  step?: number;
  isInt: boolean;
  value: number;
  units: string;
  title: string;
  disabled: boolean;
  commit(v: unknown): Promise<boolean>;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // React's onChange follows every input event; the native change event fires once, when the slider is released.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onRelease = () => {
      const raw = Number(el.value);
      if (!Number.isFinite(raw)) return;
      const v = isInt ? Math.round(raw) : cleanNumber(raw);
      void commitRef.current(v).finally(() => {
        if (alive.current) setDrag(null);
      });
    };
    el.addEventListener('change', onRelease);
    return () => el.removeEventListener('change', onRelease);
  }, [isInt]);
  const shown = drag ?? (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min);
  const sliderStep = step ?? (isInt ? 1 : cleanNumber((max - min) / 100));
  const shownText = valueWithUnits(shown, units);
  return (
    <div className="tn-slider">
      <span className="tn-slider-end mono" aria-hidden="true">
        {numText(min)}
      </span>
      <input
        ref={ref}
        type="range"
        className="tn-range"
        min={min}
        max={max}
        step={sliderStep}
        value={shown}
        disabled={disabled}
        onChange={(e) => setDrag(Number(e.target.value))}
        aria-label={`${title} slider`}
        aria-valuetext={shownText}
        title={shownText}
      />
      <span className="tn-slider-end mono" aria-hidden="true">
        {numText(max)}
      </span>
    </div>
  );
}

function BooleanEditor({ field, disabled, compact, commit }: EditorProps) {
  const on = field.value === true;
  // The object that holds the field is not there now: neither true nor false, and nothing to switch.
  const none = field.value == null;
  return (
    <Switch
      checked={on}
      disabled={disabled || none}
      big={!compact}
      onChange={(v) => void commit(v)}
      label={
        <span className={`tn-bool mono ${on ? 'on' : ''}`}>
          <span className="sr-only">{tunableTitle(field)}: </span>
          {none ? NO_VALUE : on ? '✓ true' : '✕ false'}
        </span>
      }
    />
  );
}

function TextEditor({ field, disabled, commit }: EditorProps) {
  const isChar = field.type === 'char';
  const parse = useMemo(() => scalarParser(isChar ? 'char' : 'string'), [isChar]);
  return (
    <DraftInput
      value={field.value}
      parse={parse}
      onCommit={commit}
      disabled={disabled}
      placeholder={field.value == null ? NO_VALUE : undefined}
      maxLength={isChar ? 1 : undefined}
      className={isChar ? 'tn-char' : 'tn-text'}
      ariaLabel={tunableTitle(field)}
    />
  );
}

function EnumEditor({ field, disabled, commit }: EditorProps) {
  const options = field.enumValues ?? [];
  const cur = typeof field.value === 'string' ? field.value : String(field.value ?? '');
  const all = options.includes(cur) || !cur ? options : [cur, ...options];
  return (
    <select className="select tn-enum" value={cur} title={cur || undefined} disabled={disabled} onChange={(e) => void commit(e.target.value)} aria-label={tunableTitle(field)}>
      {!cur && (
        <option value="" disabled>
          {NO_VALUE}
        </option>
      )}
      {all.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

// ------------------------------------------------------------------------------------------------ fixed length

/**
 * Whether a 1-D array field offers add and remove: a field with `fixedLength` (an OpenCV Scalar or
 * Rect, or a final 1-D array) keeps its length, so it offers neither and says why in words where the add control was;
 * every other array keeps both.  Pure (tests/vision/tunableFixedLength.test.mjs).
 */
export function arrayLengthRule(field: Pick<TunableField, 'fixedLength'>): { resizable: boolean; note: string | null } {
  const n = field.fixedLength;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return { resizable: true, note: null };
  return { resizable: false, note: `Fixed length: ${n} ${n === 1 ? 'value' : 'values'}` };
}

function ArrayEditor({ field, disabled, compact, commit }: EditorProps) {
  const arr: unknown[] = Array.isArray(field.value) ? field.value : [];
  const el = tunableElementType(field.type);
  const { resizable, note } = arrayLengthRule(field);
  const parse = useRangedParser(field, el);
  const setAt = (i: number, v: unknown) => {
    const next = arr.slice();
    next[i] = v;
    return commit(next);
  };
  return (
    <div className={`tn-array ${compact ? 'compact' : ''}`}>
      {arr.map((x, i) => (
        <span className="tn-array-item" key={i} style={resizable ? undefined : { paddingRight: 9 }}>
          <span className="tn-idx">{i}</span>
          {el === 'boolean' ? (
            <input type="checkbox" checked={x === true} disabled={disabled} onChange={(e) => void setAt(i, e.target.checked)} aria-label={`${field.name}[${i}]`} />
          ) : (
            <DraftInput
              value={x}
              parse={parse}
              onCommit={(v) => setAt(i, v)}
              disabled={disabled}
              // Text elements are as wide as their text (never cut); the tooltip has the value too.
              className={el === 'string' || el === 'char' ? 'tn-cell tn-cell-text' : 'tn-cell'}
              title={el === 'string' ? String(x ?? '') : undefined}
              ariaLabel={`${field.name}[${i}]`}
            />
          )}
          {resizable && (
            <button
              type="button"
              className="tn-x"
              disabled={disabled}
              onClick={() => void commit(arr.filter((_, j) => j !== i))}
              title={`Remove element ${i}`}
              aria-label={`Remove element ${i}`}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!arr.length && <span className="tn-array-empty">{field.value == null ? NO_VALUE : 'Empty list'}</span>}
      {resizable ? (
        <button
          type="button"
          className="tn-add"
          disabled={disabled}
          onClick={() => void commit([...arr, defaultElement(el, arr[arr.length - 1])])}
          title="Add an element at the end"
        >
          + Add
        </button>
      ) : (
        <span className="tn-array-empty tn-fixed-note" title="The robot keeps this array at its length: edit the values, not how many there are.">
          <LineIcon d={LINE_ICONS.info} size={12} className="tn-ic" /> {note}
        </span>
      )}
    </div>
  );
}

function MatrixEditor({ field, disabled, compact, commit }: EditorProps) {
  const rows: unknown[][] = Array.isArray(field.value) ? field.value.map((r) => (Array.isArray(r) ? r : [])) : [];
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const el = tunableElementType(field.type);
  const parse = useRangedParser(field, el);
  const setCell = (r: number, c: number, v: unknown) =>
    commit(rows.map((row, i) => (i === r ? Array.from({ length: Math.max(row.length, c + 1) }, (_, j) => (j === c ? v : row[j] ?? 0)) : row)));
  const addRow = () => {
    const last = rows[rows.length - 1];
    void commit([...rows, last ? last.slice() : Array.from({ length: Math.max(cols, 1) }, () => 0)]);
  };
  return (
    <div className={`tn-matrix ${compact ? 'compact' : ''}`}>
      <div className="tn-matrix-scroll">
        <table className="tn-matrix-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
              <th>
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <td className="tn-idx">{r}</td>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c}>
                    <DraftInput
                      value={row[c]}
                      parse={parse}
                      onCommit={(v) => setCell(r, c, v)}
                      disabled={disabled}
                      className="tn-cell"
                      ariaLabel={`${field.name}[${r}][${c}]`}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="tn-x"
                    disabled={disabled}
                    onClick={() => void commit(rows.filter((_, j) => j !== r))}
                    title={`Remove row ${r}`}
                    aria-label={`Remove row ${r}`}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={cols + 2} className="tn-matrix-empty">
                  {field.value == null ? NO_VALUE : 'Empty table'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <button type="button" className="tn-add" disabled={disabled} onClick={addRow} title="Add a row (a copy of the last row)">
        + Add row
      </button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ public editor

export function TunableEditor({ field, compact, unitHint }: { field: TunableField; compact?: boolean; unitHint?: string }): JSX.Element {
  const connected = useRobot((s) => s.status === 'connected');
  const { pending, commit } = useCommit(field);
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef(field.value);

  useEffect(() => {
    if (!tunableValuesEqual(prev.current, field.value)) {
      prev.current = field.value;
      restartAnimation(ref.current, 'tn-flash');
    }
  }, [field.value]);

  const lockReason = useTunableLock(field);
  const ro = !!field.readOnly;
  const disabled = ro || !connected || lockReason != null;
  const title = ro
    ? field.readOnlyReason || 'Read-only: this field cannot be tuned live.'
    : !connected
      ? 'Connect to the robot to edit this value.'
      : lockReason
        ? `${lockReason}.`
        : undefined;
  const props: EditorProps = { field, disabled, compact: !!compact, unitHint: unitHint ?? '', commit };

  const depth = tunableArrayDepth(field.type);
  let body: JSX.Element;
  if (depth >= 2) body = <MatrixEditor {...props} />;
  else if (depth === 1) body = <ArrayEditor {...props} />;
  else if (NUMERIC_TYPES.has(field.type)) body = <NumberEditor {...props} />;
  else if (field.type === 'boolean') body = <BooleanEditor {...props} />;
  else if (field.type === 'enum') body = <EnumEditor {...props} />;
  else body = <TextEditor {...props} />;

  return (
    <div ref={ref} className={`tn-editor ${compact ? 'compact' : ''} ${ro ? 'ro' : ''} ${depth ? 'tn-editor-array' : ''}`} title={title}>
      {body}
      {ro && compact && <span className="badge off tn-ro-tag">Read-only</span>}
      {!ro && compact && lockReason && (
        <span className="badge off tn-ro-tag" title={`${lockReason}.`}>
          <LineIcon d={LINE_ICONS.lock} size={12} className="tn-ic" /> Locked
          <span className="sr-only">: {lockReason}</span>
        </span>
      )}
      {pending && <span className="spinner tn-pending" role="status" aria-label="Sending to the robot" />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ source badge

/** The field's source in words ("Kinetic", "FTC Dashboard @Config", "Panels @Configurable"); never color alone. */
export function TunableSourceBadge({ field }: { field: Pick<TunableField, 'source'> }): JSX.Element {
  const src = tunableSource(field);
  return (
    <span className="chip tn-meta-chip tn-source" title={SOURCE_HINT[src]} data-source={src}>
      <span className="sr-only">Source: </span>
      {SOURCE_LABEL[src]}
    </span>
  );
}

/** "Also editable in FTC Dashboard. The last change wins." under a field from an FTC Dashboard @Config class, else nothing. */
export function TunableSourceNote({ field }: { field: Pick<TunableField, 'source'> }): JSX.Element | null {
  const note = sourceNote(field);
  if (!note) return null;
  return (
    <div className="tn-lock-note tn-source-note">
      <LineIcon d={LINE_ICONS.info} size={12} className="tn-ic" /> {note}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ live gain topic

/**
 * Number box for a writable robot topic (a live gain from Kinetic.pidf(...)): one setTopic per edit, nothing is kept
 * or resent after a reconnect.  The topic's meta min / max refuse a typed value outside them before it is sent.
 */
export function TopicNumberEditor({ topic, label }: { topic: TopicInfo; label: string }): JSX.Element {
  const value = useRobot((s) => s.values[topic.name]);
  const connected = useRobot((s) => s.status === 'connected');
  const locked = useLiveTuningLocked();
  const [pending, setPending] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const units = typeof topic.meta?.units === 'string' ? topic.meta.units.trim() : '';
  const { min, max, step } = topic.meta ?? {};
  const stepBy = typeof step === 'number' && Number.isFinite(step) && step > 0 ? step : null;
  const parse = useMemo(
    () => rangedParser('double', { name: topic.name, type: 'double', declared: true, min, max, units }),
    [topic.name, min, max, units],
  );
  const commit = async (v: unknown): Promise<boolean> => {
    setPending(true);
    try {
      const r = await useRobot.getState().setTopic(topic.name, v);
      if (!r.ok) notify(`Could not set ${label}: ${r.error ?? 'the robot refused the value.'}`, 'err');
      return r.ok;
    } catch (e) {
      notifyError(`Could not set ${label}`, e);
      return false;
    } finally {
      if (alive.current) setPending(false);
    }
  };
  const disabled = !connected || locked;
  const now = typeof value === 'number' && Number.isFinite(value) ? value : null;
  // One declared step up or down, like a tunable's buttons (Shift: ten steps, Alt: a tenth), kept inside min and max.
  const stepButton = (dir: 1 | -1) => {
    if (stepBy == null) return null;
    const atEnd = now != null && (dir < 0 ? typeof min === 'number' && now <= min : typeof max === 'number' && now >= max);
    return (
      <button
        type="button"
        className="tn-step"
        disabled={disabled || now == null || atEnd}
        onClick={(e) => {
          let next = cleanNumber((now ?? 0) + dir * stepBy * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1));
          if (typeof min === 'number') next = Math.max(min, next);
          if (typeof max === 'number') next = Math.min(max, next);
          void commit(next);
        }}
        title={atEnd ? `At the ${dir < 0 ? 'lowest' : 'highest'} allowed value` : `${dir < 0 ? '-' : '+'} ${numText(stepBy)} (Shift: ×10, Alt: ÷10)`}
        aria-label={`${dir < 0 ? 'Decrease' : 'Increase'} ${label}`}
      >
        {dir < 0 ? '−' : '+'}
      </button>
    );
  };
  const title = !connected ? 'Connect to the robot to edit this value.' : locked ? `${LOCK_REASON.liveTuning}.` : undefined;
  return (
    <div className="tn-editor" title={title}>
      <div className="tn-num-line">
        <div className={`tn-num ${disabled ? 'disabled' : ''}`}>
          {stepButton(-1)}
          <DraftInput
            value={typeof value === 'number' ? value : undefined}
            parse={parse}
            onCommit={commit}
            disabled={disabled}
            className={`tn-num-input ${stepBy == null ? 'tn-num-solo' : ''}`}
            ariaLabel={units ? `${label} (${units})` : label}
            placeholder="—"
          />
          {stepButton(1)}
        </div>
        {units && (
          <span className="tn-units" aria-hidden="true">
            {units}
          </span>
        )}
      </div>
      {pending && <span className="spinner tn-pending" role="status" aria-label="Sending to the robot" />}
    </div>
  );
}
