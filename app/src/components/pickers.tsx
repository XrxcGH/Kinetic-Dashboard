// Small form controls used by the specialized widgets' settings: topic and tunable pickers, number fields, segmented control.
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { TopicInfo, TunableField } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { useTopicNames } from '../robot/discover';
import './panelKit.css';

/** Text input with suggestions from the robot's topic list (any name may be typed, even one the robot has not sent yet). */
export function TopicInput({
  value,
  onChange,
  placeholder,
  filter,
  width,
}: {
  value: string;
  onChange(v: string): void;
  placeholder?: string;
  filter?: (t: TopicInfo) => boolean;
  width?: number | string;
}) {
  const id = useId();
  const names = useTopicNames(filter);
  return (
    <>
      <input
        className="input mono"
        list={id}
        value={value}
        placeholder={placeholder ?? 'Topic name'}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: width ?? '100%' }}
        spellCheck={false}
      />
      <datalist id={id}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}

/** Several topic names; empty = automatic (described by `autoText`). */
export function TopicListInput({
  value,
  onChange,
  autoText,
  filter,
}: {
  value: string[] | null;
  onChange(v: string[] | null): void;
  autoText: string;
  filter?: (t: TopicInfo) => boolean;
}) {
  const [draft, setDraft] = useState('');
  const list = value ?? [];
  return (
    <div className="col" style={{ gap: 8, minWidth: 0 }}>
      <div className="row" style={{ gap: 6 }}>
        {list.length === 0 && <span className="hint">{autoText}</span>}
        {list.map((n) => (
          <span key={n} className="chip" title={n}>
            <span className="sp-ellipsis" style={{ maxWidth: 220 }}>
              {n}
            </span>
            <button
              type="button"
              className="sp-chip-x"
              onClick={() => {
                const next = list.filter((x) => x !== n);
                onChange(next.length ? next : null);
              }}
              title="Remove"
              aria-label={`Remove ${n}`}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <TopicInput value={draft} onChange={setDraft} filter={filter} placeholder="Add a topic…" />
        <button
          className="btn small"
          disabled={!draft.trim()}
          onClick={() => {
            const n = draft.trim();
            if (n && !list.includes(n)) onChange([...list, n]);
            setDraft('');
          }}
        >
          Add
        </button>
        {list.length > 0 && (
          <button className="btn small ghost" onClick={() => onChange(null)} title="Go back to automatic">
            Auto
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Picks a tunable by id.  Shows a search box; candidates are sorted by `score` (higher first) then name.
 * value '' / null = automatic (`autoLabel`).
 */
export function TunablePicker({
  value,
  onChange,
  accept,
  score,
  autoLabel,
}: {
  value: string | null;
  onChange(id: string | null): void;
  accept?: (f: TunableField) => boolean;
  score?: (f: TunableField) => number;
  autoLabel?: string;
}) {
  const byId = useRobot((s) => s.tunableById);
  const [q, setQ] = useState('');
  const options = useMemo(() => {
    const terms = q
      .toLowerCase()
      .split(/[\s*]+/)
      .filter(Boolean);
    const list = Object.values(byId).filter((f) => (!accept || accept(f)) && terms.every((t) => f.id.toLowerCase().includes(t)));
    list.sort((a, b) => (score ? score(b) - score(a) : 0) || a.id.localeCompare(b.id));
    return list.slice(0, 200);
  }, [byId, q, accept, score]);
  return (
    <div className="col" style={{ gap: 6, minWidth: 0 }}>
      <input className="input" placeholder="Search tunables (e.g. FLYWHEEL P, kP, PIDF)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tunables" />
      <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} style={{ width: '100%' }} aria-label="Tunable">
        <option value="">{autoLabel ?? '(automatic)'}</option>
        {value && !byId[value] && <option value={value}>{value} (not on the robot)</option>}
        {options.map((f) => (
          <option key={f.id} value={f.id}>
            {f.id}
            {f.readOnly ? ' (read-only)' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Number input that commits on blur / Enter (so typing "1." is not reformatted while editing). */
export function NumberInput({
  value,
  onChange,
  step,
  min,
  max,
  width,
  disabled,
  title,
  className,
  ariaLabel,
}: {
  value: number;
  onChange(v: number): void;
  step?: number;
  min?: number;
  max?: number;
  width?: number | string;
  disabled?: boolean;
  title?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text == null) return;
    const v = parseFloat(text);
    setText(null);
    if (Number.isFinite(v)) onChange(min != null || max != null ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)) : v);
  };
  return (
    <input
      className={className ?? 'input mono'}
      type="number"
      value={text ?? (Number.isFinite(value) ? String(value) : '')}
      step={step ?? 'any'}
      min={min}
      max={max}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel ?? title}
      style={{ width: width ?? 96 }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(null);
      }}
    />
  );
}

const ROVING_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End']);

/**
 * Keyboard for a radiogroup (WAI-ARIA radio pattern): Left / Up pick the previous option, Right / Down the next one
 * (wrapping), Home / End the first / last; disabled options are skipped and focus follows the choice.  Put it on the
 * role="radiogroup" element; its role="radio" children must be in the same order as `values`.  Give the checked radio
 * tabIndex 0 and the others -1 (see rovingTabIndex) so the whole group is one Tab stop.  For a tablist, pass
 * itemRole 'tab' (the selected tab moves with the arrows the same way).
 */
export function rovingKeyDown<T>(
  e: KeyboardEvent<HTMLElement>,
  values: readonly T[],
  current: T,
  onChange: (v: T) => void,
  isDisabled?: (v: T, index: number) => boolean,
  itemRole: 'radio' | 'tab' = 'radio',
): void {
  if (!ROVING_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const enabled = values.map((_, i) => i).filter((i) => !isDisabled?.(values[i], i));
  if (!enabled.length) return;
  e.preventDefault();
  const pos = enabled.indexOf(values.indexOf(current));
  let next: number;
  if (e.key === 'Home') next = enabled[0];
  else if (e.key === 'End') next = enabled[enabled.length - 1];
  else {
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    next = pos < 0 ? enabled[dir > 0 ? 0 : enabled.length - 1] : enabled[(pos + dir + enabled.length) % enabled.length];
  }
  if (values[next] !== current) onChange(values[next]);
  e.currentTarget.querySelectorAll<HTMLElement>(`[role="${itemRole}"]`)[next]?.focus();
}

/** tabIndex for option `index` of a radiogroup: the checked option, or the first enabled one when none is checked. */
export function rovingTabIndex<T>(values: readonly T[], current: T, index: number, isDisabled?: (v: T, index: number) => boolean): 0 | -1 {
  const sel = values.indexOf(current);
  if (sel >= 0 && !isDisabled?.(values[sel], sel)) return index === sel ? 0 : -1;
  const first = values.findIndex((v, i) => !isDisabled?.(v, i));
  return index === first ? 0 : -1;
}

/** Segmented control (.seg): a radiogroup, one Tab stop, arrow keys move the choice. */
export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange(v: T): void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const values = options.map((o) => o.value);
  return (
    <div
      className="seg"
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      style={{ maxWidth: '100%' }}
      onKeyDown={disabled ? undefined : (e) => rovingKeyDown(e, values, value, onChange)}
    >
      {options.map((o, i) => (
        <button
          type="button"
          key={String(o.value)}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
          title={o.title}
          disabled={disabled}
          role="radio"
          aria-checked={o.value === value}
          tabIndex={rovingTabIndex(values, value, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A label + control row for settings forms. */
export function Row({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <>
      <div className="label">{label}</div>
      <div className="col" style={{ gap: 4, minWidth: 0 }}>
        {children}
        {hint && <div className="hint">{hint}</div>}
      </div>
    </>
  );
}
