// Per-type inline editor for one tunable field (used by the Tunables page and the dashboard "tunable" widget).
//   <TunableEditor field={field} />            commits with useRobot.getState().tune(field.id, value)
// Numbers: typed entry (Enter / leaving the box commits, Esc cancels) and step buttons (Shift = x10, Alt = /10).
// Booleans: switch.  Strings / chars: text box.  Enums: dropdown.  1-D arrays: one box per element (+ / x).
// double[][] / int[][]: editable table with add / remove row.  Read-only fields are grayed out with the reason.
// `compact` (dashboard widget): shorter controls that fill the width of a 12 px padded card.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import type { TunableField, TunableType } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { Switch } from './Switch';
import { notify, notifyError } from './toast';
import '../styles/tunables.css';

const INT_TYPES = new Set<string>(['int', 'long', 'short', 'byte']);
const INT_RANGE: Record<string, [number, number]> = {
  byte: [-128, 127],
  short: [-32768, 32767],
  int: [-2147483648, 2147483647],
  long: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};
const NUMERIC_TYPES = new Set<string>(['double', 'float', 'int', 'long', 'short', 'byte']);

/** 'double[][]' -> 'double', 'int[]' -> 'int', 'double' -> 'double'. */
export function tunableElementType(t: TunableType | string): string {
  return t.replace(/\[\]/g, '');
}
export function tunableArrayDepth(t: TunableType | string): number {
  return (t.match(/\[\]/g) || []).length;
}

function cleanNumber(n: number): number {
  return Number.isFinite(n) ? parseFloat(n.toPrecision(12)) : n;
}

function numText(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return String(cleanNumber(n));
}

/** Display text for any tunable value: strings are quoted, arrays bracketed, numbers without float noise. */
export function formatTunableValue(v: unknown): string {
  if (v === undefined) return '—';
  if (v === null) return 'null';
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => formatTunableValue(x)).join(', ') + ']';
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Deep equality with a tiny relative tolerance for numbers (Java float -> JSON double round trips). */
export function tunableValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!tunableValuesEqual(a[i], b[i])) return false;
    return true;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function replayClass(el: Element | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

type Parsed = { ok: true; value: unknown } | { ok: false; error?: string };

/** Parser for one scalar of the given element type. */
function scalarParser(elType: string): (text: string) => Parsed {
  if (NUMERIC_TYPES.has(elType)) {
    const isInt = INT_TYPES.has(elType);
    return (text) => {
      const t = text.trim();
      if (!t) return { ok: false };
      const n = Number(t);
      if (!Number.isFinite(n)) return { ok: false, error: `"${t}" is not a number.` };
      if (!isInt) return { ok: true, value: n };
      const r = Math.round(n);
      const [lo, hi] = INT_RANGE[elType] ?? INT_RANGE.long;
      if (r < lo || r > hi) return { ok: false, error: `${r} is out of range for ${elType} (${lo} to ${hi}).` };
      return { ok: true, value: r };
    };
  }
  if (elType === 'char') {
    return (text) => (text.length ? { ok: true, value: text.slice(0, 1) } : { ok: false, error: 'A char needs exactly one character.' });
  }
  if (elType === 'boolean') {
    return (text) => {
      const t = text.trim().toLowerCase();
      if (t === 'true' || t === '1') return { ok: true, value: true };
      if (t === 'false' || t === '0') return { ok: true, value: false };
      return { ok: false, error: 'Use true or false.' };
    };
  }
  return (text) => ({ ok: true, value: text });
}

function scalarFormat(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return numText(v);
  return String(v);
}

function defaultElement(elType: string, sample: unknown): unknown {
  if (sample !== undefined) return Array.isArray(sample) ? sample.slice() : sample;
  if (NUMERIC_TYPES.has(elType)) return 0;
  if (elType === 'boolean') return false;
  return '';
}

/** Step size for the +/- buttons, from the magnitude of the compiled default (stable while tuning). */
function stepFor(field: TunableField): number {
  const isInt = INT_TYPES.has(field.type);
  const base = typeof field.defaultValue === 'number' && field.defaultValue !== 0 ? field.defaultValue : typeof field.value === 'number' ? field.value : 0;
  const d = Math.abs(base);
  if (!d) return isInt ? 1 : 0.1;
  const step = Math.pow(10, Math.floor(Math.log10(d)) - 1);
  return isInt ? Math.max(1, Math.round(step)) : step;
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
        notify(`Could not set ${f.name}: ${r.error ?? 'the robot refused the value.'}`, 'err');
        return false;
      }
      return true;
    } catch (e) {
      notifyError(`Could not set ${f.name}`, e);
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
    if (text === formatted) return;
    const p = parse(text);
    if (!p.ok) {
      replayClass(ref.current, 'tn-shake');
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

// ------------------------------------------------------------------------------------------------ per-type editors

interface EditorProps {
  field: TunableField;
  disabled: boolean;
  compact: boolean;
  commit(v: unknown): Promise<boolean>;
}

function NumberEditor({ field, disabled, compact, commit }: EditorProps) {
  const isInt = INT_TYPES.has(field.type);
  const value = typeof field.value === 'number' ? field.value : Number(field.value);
  const step = useMemo(() => stepFor(field), [field.id, field.type, field.defaultValue]); // eslint-disable-line react-hooks/exhaustive-deps
  const parse = useMemo(() => scalarParser(field.type), [field.type]);
  const bump = (dir: 1 | -1, e: ReactMouseEvent) => {
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const s = isInt ? Math.max(1, Math.round(step * mult)) : step * mult;
    let next = (Number.isFinite(value) ? value : 0) + dir * s;
    next = isInt ? Math.round(next) : cleanNumber(next);
    const range = INT_RANGE[field.type];
    if (range) next = Math.min(range[1], Math.max(range[0], next));
    void commit(next);
  };
  const stepText = numText(isInt ? Math.max(1, Math.round(step)) : step);
  return (
    <div className={`tn-num ${compact ? 'compact' : ''} ${disabled ? 'disabled' : ''}`}>
      <button
        type="button"
        className="tn-step"
        disabled={disabled}
        onClick={(e) => bump(-1, e)}
        title={`- ${stepText}  (Shift: x10, Alt: /10)`}
        aria-label={`Decrease ${field.name}`}
      >
        −
      </button>
      <DraftInput
        value={value}
        parse={parse}
        onCommit={commit}
        disabled={disabled}
        className={`tn-num-input ${compact ? 'compact' : ''}`}
        ariaLabel={field.name}
        title={isInt ? `${field.type}: whole numbers only` : field.type}
      />
      <button
        type="button"
        className="tn-step"
        disabled={disabled}
        onClick={(e) => bump(1, e)}
        title={`+ ${stepText}  (Shift: x10, Alt: /10)`}
        aria-label={`Increase ${field.name}`}
      >
        +
      </button>
    </div>
  );
}

function BooleanEditor({ field, disabled, compact, commit }: EditorProps) {
  const on = field.value === true;
  return (
    <Switch
      checked={on}
      disabled={disabled}
      big={!compact}
      onChange={(v) => void commit(v)}
      label={
        <span className={`tn-bool mono ${on ? 'on' : ''}`}>
          <span className="sr-only">{field.name}: </span>
          {on ? '✓ true' : '✕ false'}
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
      maxLength={isChar ? 1 : undefined}
      className={isChar ? 'tn-char' : 'tn-text'}
      ariaLabel={field.name}
    />
  );
}

function EnumEditor({ field, disabled, commit }: EditorProps) {
  const options = field.enumValues ?? [];
  const cur = typeof field.value === 'string' ? field.value : String(field.value ?? '');
  const all = options.includes(cur) || !cur ? options : [cur, ...options];
  return (
    <select className="select tn-enum" value={cur} disabled={disabled} onChange={(e) => void commit(e.target.value)} aria-label={field.name}>
      {all.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

function ArrayEditor({ field, disabled, compact, commit }: EditorProps) {
  const arr: unknown[] = Array.isArray(field.value) ? field.value : [];
  const el = tunableElementType(field.type);
  const parse = useMemo(() => scalarParser(el), [el]);
  const setAt = (i: number, v: unknown) => {
    const next = arr.slice();
    next[i] = v;
    return commit(next);
  };
  return (
    <div className={`tn-array ${compact ? 'compact' : ''}`}>
      {arr.map((x, i) => (
        <span className="tn-array-item" key={i}>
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
        </span>
      ))}
      {!arr.length && <span className="tn-array-empty">Empty list</span>}
      <button
        type="button"
        className="tn-add"
        disabled={disabled}
        onClick={() => void commit([...arr, defaultElement(el, arr[arr.length - 1])])}
        title="Add an element at the end"
      >
        + Add
      </button>
    </div>
  );
}

function MatrixEditor({ field, disabled, compact, commit }: EditorProps) {
  const rows: unknown[][] = Array.isArray(field.value) ? field.value.map((r) => (Array.isArray(r) ? r : [])) : [];
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const el = tunableElementType(field.type);
  const parse = useMemo(() => scalarParser(el), [el]);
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
                  Empty table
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

export function TunableEditor({ field, compact }: { field: TunableField; compact?: boolean }): JSX.Element {
  const connected = useRobot((s) => s.status === 'connected');
  const { pending, commit } = useCommit(field);
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef(field.value);

  useEffect(() => {
    if (!tunableValuesEqual(prev.current, field.value)) {
      prev.current = field.value;
      replayClass(ref.current, 'tn-flash');
    }
  }, [field.value]);

  const ro = !!field.readOnly;
  const disabled = ro || !connected;
  const title = ro
    ? field.readOnlyReason || 'Read-only: this field cannot be tuned live.'
    : !connected
      ? 'Connect to the robot to edit this value.'
      : undefined;
  const props: EditorProps = { field, disabled, compact: !!compact, commit };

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
      {pending && <span className="spinner tn-pending" role="status" aria-label="Sending to the robot" />}
    </div>
  );
}
