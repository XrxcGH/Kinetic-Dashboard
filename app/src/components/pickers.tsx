// Small form controls used by the specialized widgets' settings: topic and tunable pickers, number fields, segmented control.
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { TopicInfo, TunableField } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { useTopicNames } from '../robot/discover';
import { rovingKeyDown, rovingTabIndex } from '../lib/a11y';
import { parseDecimal } from '../lib/num';
import { NumberBox, NumberNote, useRefusedText } from './NumberBox';
import { TopicNote, useTopicNote } from './TopicNote';
import './panelKit.css';

/**
 * Text input with suggestions from the robot's topic list (any name may be typed, even one the robot has not sent yet).
 * A name the robot does not send gets a note under it.  `reads`: the topic the card reads for this value, when that can
 * be another one (a built-in name found by role) or none ('': the setting is off or automatic).
 */
export function TopicInput({
  value,
  onChange,
  placeholder,
  filter,
  width,
  reads,
}: {
  value: string;
  onChange(v: string): void;
  placeholder?: string;
  filter?: (t: TopicInfo) => boolean;
  width?: number | string;
  reads?: string;
}) {
  const id = useId();
  const names = useTopicNames(filter);
  const note = useTopicNote(reads ?? value, names);
  return (
    <div className="col" style={{ gap: 4, minWidth: 0, width: width ?? '100%' }}>
      <input
        className="input mono"
        list={id}
        aria-describedby={note ? `${id}-note` : undefined}
        value={value}
        placeholder={placeholder ?? 'Topic name'}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: '100%' }}
        spellCheck={false}
      />
      <datalist id={id}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {note && <TopicNote id={`${id}-note`} text={note} />}
    </div>
  );
}

/** The note for one name of a list. */
function ListedTopicNote({ name, filter }: { name: string; filter?: (t: TopicInfo) => boolean }) {
  const note = useTopicNote(name, useTopicNames(filter));
  return note ? <TopicNote text={note} /> : null;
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
      {list.map((n) => (
        <ListedTopicNote key={n} name={n} filter={filter} />
      ))}
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap', alignItems: 'flex-start' }} data-own-enter>
        <TopicInput value={draft} onChange={setDraft} filter={filter} placeholder="Add a topic…" />
        <button
          className="btn"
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
          <button className="btn ghost" onClick={() => onChange(null)} title="Go back to automatic">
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
      <input className="input" placeholder="Search tunables (for example kP or FLYWHEEL P)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tunables" data-own-enter />
      <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} style={{ width: '100%' }} aria-label="Tunable">
        <option value="">{autoLabel ?? '(Automatic)'}</option>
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
  onEmpty,
  placeholder,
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
  /** The box was emptied.  Without it, the number comes back. */
  onEmpty?(): void;
  placeholder?: string;
  step?: number;
  min?: number;
  max?: number;
  width?: number | string;
  disabled?: boolean;
  title?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const refused = useRefusedText(text);
  const commit = () => {
    if (text == null || refused.leave()) return;
    const v = parseDecimal(text);
    setText(null);
    if (!text.trim()) onEmpty?.();
    else if (Number.isFinite(v)) onChange(min != null || max != null ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)) : v);
  };
  return (
    <>
      <NumberBox
        className={className ?? 'input mono'}
        text={text ?? (Number.isFinite(value) ? String(value) : '')}
        onText={setText}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        placeholder={placeholder}
        title={title}
        aria-label={ariaLabel ?? title}
        aria-describedby={refused.note ? id : undefined}
        style={{ width: width ?? 96 }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setText(null);
        }}
      />
      <NumberNote id={id} text={refused.note} />
    </>
  );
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
      <div className={hint ? 'label label-top' : 'label'}>{label}</div>
      <div className="col" style={{ gap: 4, minWidth: 0 }}>
        {children}
        {hint && <div className="hint">{hint}</div>}
      </div>
    </>
  );
}
