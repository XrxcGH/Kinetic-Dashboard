// Shared form controls of the Auto Builder panels: number fields with units, validation, steppers, and an optional
// slider; text fields; segmented choices; collapsible sections; and a combobox for named-command names.
//
// Edits and undo: every field opens a gesture when it gets the focus (`field:<label>:<n>`), passes that id with each
// change (the store collapses them into one undo step), and calls onDone when the focus leaves it (the caller then
// closes the gesture with store.endGesture).
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cssZoomFactor } from '../../lib/uiScale';
import { formatNumber, metricHint, metricText, parseNumberText, stepperRoom, stepValue, typedToRestore, type NumberRule } from './logic';

let gestureSeq = 0;
/** A fresh gesture id (one per focus session of a field, or one per discrete action). */
export function newGesture(name: string): string {
  gestureSeq += 1;
  return `field:${name}:${gestureSeq}`;
}

/** Tracks one gesture per focus session of a group of elements. */
function useFieldGesture(name: string, onDone?: () => void) {
  const ref = useRef<string | null>(null);
  const get = () => (ref.current ??= newGesture(name));
  const end = () => {
    if (ref.current !== null) {
      ref.current = null;
      onDone?.();
    }
  };
  return { get, end };
}

const UNIT_WORDS: Record<string, string> = {
  in: 'inches',
  '°': 'degrees',
  'in/s': 'inches per second',
  'in/s²': 'inches per second squared',
  '°/s': 'degrees per second',
  '°/s²': 'degrees per second squared',
  s: 'seconds',
  lb: 'pounds',
  'lb·in²': 'pound square inches',
  RPM: 'RPM',
  '%': 'percent',
  ':1': 'to 1',
};

// ------------------------------------------------------------------------------------------------ number field

export interface NumberFieldProps extends NumberRule {
  label: string;
  value: number | null;
  onChange(v: number | null, gesture: string): void;
  onDone?(): void;
  /** Unit shown after the number (in, °, in/s, …). */
  unit?: string;
  /** Stepper and arrow-key step (default 1); Shift and Page keys use bigStep (default 10 × step). */
  step?: number;
  bigStep?: number;
  /** Decimals shown (default 2; trailing zeros dropped). */
  decimals?: number;
  /** Shown in an empty optional field ("Same as acceleration"). */
  placeholder?: string;
  disabled?: boolean;
  hint?: ReactNode;
  /** A non-blocking problem (drawn with a warning sign and text). */
  warning?: ReactNode;
  /** Adds a range slider under the field. */
  slider?: { min: number; max: number; step?: number };
  /** Hides the visible label (it stays the accessible name). */
  hideLabel?: boolean;
  className?: string;
  /** Tab order of the input (the command tree keeps only the current row's editors in the Tab order). */
  inputTabIndex?: number;
}

export function NumberField(p: NumberFieldProps) {
  const id = useId();
  const step = p.step ?? 1;
  const bigStep = p.bigStep ?? step * 10;
  const decimals = p.decimals ?? 2;
  const [text, setText] = useState(() => formatNumber(p.value, decimals));
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const gesture = useFieldGesture(p.label, p.onDone);
  // Typing commits every valid prefix ("50" on the way to a refused "500"), so a refused entry goes back to the value
  // before the typing.
  const typed = useRef<{ from: number | null; to: number | null } | null>(null);
  const rule: NumberRule = { min: p.min, max: p.max, minExclusive: p.minExclusive, optional: p.optional, integer: p.integer };

  // Follow outside changes (canvas drags, undo) while the field is not being typed in.
  useEffect(() => {
    if (!focused.current) {
      setText(formatNumber(p.value, decimals));
      setError(null);
    }
  }, [p.value, decimals]);

  const commit = (v: number | null) => {
    if (p.disabled) return;
    if (v === p.value) return;
    p.onChange(v, gesture.get());
  };
  const onText = (t: string) => {
    setText(t);
    const r = parseNumberText(t, rule, p.unit);
    if (r.ok) {
      setError(null);
      typed.current = { from: typed.current ? typed.current.from : p.value, to: r.value };
      commit(r.value);
    } else setError(r.error);
  };
  /** The value a refused entry goes back to, or undefined when there is nothing to take back. */
  const refusedFrom = () => (error ? typedToRestore(typed.current, p.value, decimals) : undefined);
  /** Ends the typing: shows the value, after taking back what a refused entry left. */
  const settle = () => {
    const back = refusedFrom();
    typed.current = null;
    if (back !== undefined) commit(back);
    setText(formatNumber(back !== undefined ? back : p.value, decimals));
    setError(null);
  };
  const stepBy = (dir: 1 | -1, big = false) => {
    if (p.disabled) return;
    const back = refusedFrom();
    const v = stepValue(back !== undefined ? back : p.value, dir, big ? bigStep : step, rule);
    setText(formatNumber(v, decimals));
    setError(null);
    typed.current = null;
    commit(v);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepBy(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      stepBy(e.key === 'PageUp' ? 1 : -1, true);
    } else if (e.key === 'Enter') {
      settle();
      e.currentTarget.select();
    } else if (e.key === 'Escape' && error) {
      e.stopPropagation();
      settle();
    }
  };

  const msgId = `${id}-msg`;
  const unitWord = p.unit ? UNIT_WORDS[p.unit] ?? p.unit : '';
  const metric = metricText(p.unit, p.value);
  const metricTip = metricHint(p.unit, p.value);
  const sliderVal = Math.max(p.slider?.min ?? 0, Math.min(p.slider?.max ?? 0, p.value ?? p.slider?.min ?? 0));
  const room = stepperRoom({ unit: p.unit, decimals: p.integer ? 0 : decimals, min: p.min, max: p.max });
  return (
    <div
      className={`ab-num${p.disabled ? ' disabled' : ''}${p.className ? ` ${p.className}` : ''}`}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        focused.current = false;
        settle();
        gesture.end();
      }}
    >
      <label className={p.hideLabel ? 'sr-only' : 'ab-field-label'} htmlFor={id}>
        {p.label}
      </label>
      <div className={`ab-num-box${error ? ' invalid' : ''}`}>
        <input
          id={id}
          className="ab-num-input"
          type="text"
          inputMode="decimal"
          role="spinbutton"
          autoComplete="off"
          spellCheck={false}
          value={text}
          placeholder={p.placeholder}
          disabled={p.disabled}
          aria-valuenow={p.value ?? undefined}
          aria-valuemin={p.min}
          aria-valuemax={p.max}
          aria-valuetext={p.value === null ? p.placeholder ?? 'None' : `${formatNumber(p.value, decimals)} ${unitWord}${metric ? ` (${metric})` : ''}`.trim()}
          tabIndex={p.inputTabIndex}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || p.warning || p.hint ? msgId : undefined}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onKey}
        />
        {p.unit && (
          <span className="ab-num-unit" aria-hidden title={metricTip ?? undefined}>
            {p.unit}
          </span>
        )}
        {/* Side by side, so each step button is a full 24 px wide target (stacked halves would be 15 px tall).  A box
            too narrow for the longest value, its unit, and both buttons hides them (stepperRoom), so the number is
            never cut. */}
        <span className={`ab-num-steps ${room === null ? 'room-none' : `room-${room}`}`}>
          <button type="button" tabIndex={-1} disabled={p.disabled} aria-label={`Decrease ${p.label}`} title={`Decrease (Down arrow; Shift for ${formatNumber(bigStep, 3)})`} onClick={() => stepBy(-1)}>
            <svg viewBox="0 0 10 10" aria-hidden>
              <path d="M1.5 5h7" />
            </svg>
          </button>
          <button type="button" tabIndex={-1} disabled={p.disabled} aria-label={`Increase ${p.label}`} title={`Increase (Up arrow; Shift for ${formatNumber(bigStep, 3)})`} onClick={() => stepBy(1)}>
            <svg viewBox="0 0 10 10" aria-hidden>
              <path d="M1.5 5h7M5 1.5v7" />
            </svg>
          </button>
        </span>
      </div>
      {p.slider && (
        <input
          type="range"
          className="ab-num-slider"
          min={p.slider.min}
          max={p.slider.max}
          step={p.slider.step ?? step}
          value={sliderVal}
          disabled={p.disabled}
          aria-label={`${p.label} slider`}
          aria-valuetext={`${formatNumber(sliderVal, decimals)} ${unitWord}`.trim()}
          onChange={(e) => {
            const v = Number(e.target.value);
            setText(formatNumber(v, decimals));
            setError(null);
            typed.current = null;
            commit(v);
          }}
        />
      )}
      {(error || p.warning || p.hint) && (
        <div id={msgId} className="ab-field-msgs">
          {error && (
            <div className="ab-msg error" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}
          {!error && p.warning && (
            <div className="ab-msg warn">
              <span aria-hidden>⚠</span>
              <span>{p.warning}</span>
            </div>
          )}
          {p.hint && <div className="ab-msg hint">{p.hint}</div>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ text field

export function TextField(p: {
  label: string;
  value: string;
  onChange(v: string, gesture: string): void;
  onDone?(): void;
  placeholder?: string;
  /** Returns an error message, or null when the text is fine (invalid text is not committed). */
  validate?(v: string): string | null;
  hint?: ReactNode;
  disabled?: boolean;
  list?: string[];
  hideLabel?: boolean;
  maxLength?: number;
}) {
  const id = useId();
  const [text, setText] = useState(p.value);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const gesture = useFieldGesture(p.label, p.onDone);
  useEffect(() => {
    if (!focused.current) setText(p.value);
  }, [p.value]);
  const listId = p.list?.length ? `${id}-list` : undefined;
  return (
    <div
      className="ab-text"
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
        setText(p.value);
        setError(null);
        gesture.end();
      }}
    >
      <label className={p.hideLabel ? 'sr-only' : 'ab-field-label'} htmlFor={id}>
        {p.label}
      </label>
      <input
        id={id}
        className={`input small ab-text-input`}
        value={text}
        placeholder={p.placeholder}
        disabled={p.disabled}
        maxLength={p.maxLength ?? 64}
        list={listId}
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || p.hint ? `${id}-msg` : undefined}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          const err = p.validate ? p.validate(v) : null;
          setError(err);
          if (!err && v !== p.value) p.onChange(v, gesture.get());
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && error) {
            e.stopPropagation();
            setText(p.value);
            setError(null);
          }
        }}
      />
      {listId && (
        <datalist id={listId}>
          {p.list!.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
      {(error || p.hint) && (
        <div id={`${id}-msg`} className="ab-field-msgs">
          {error && (
            <div className="ab-msg error" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}
          {p.hint && <div className="ab-msg hint">{p.hint}</div>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ choices

export interface ChoiceOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Plain-text name (for tooltips and screen readers when label is not a string). */
  text?: string;
  disabled?: boolean;
}

/** Segmented single choice (radio group with arrow keys). value null = nothing chosen ("custom"). */
export function Segmented<T extends string>(p: {
  label: string;
  value: T | null;
  options: ChoiceOption<T>[];
  onChange(v: T): void;
  hideLabel?: boolean;
  disabled?: boolean;
  /** Stretch the buttons over the full width. */
  block?: boolean;
  /** Lay the buttons out in a grid of this many equal columns (wraps into rows). */
  columns?: number;
}) {
  const labelId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = p.options.map((o, i) => (o.disabled || p.disabled ? -1 : i)).filter((i) => i >= 0);
  const current = p.options.findIndex((o) => o.value === p.value);
  const focusable = current >= 0 && !p.options[current].disabled ? current : enabled[0] ?? -1;
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir || !enabled.length) return;
    e.preventDefault();
    const at = enabled.indexOf(i);
    const next = enabled[(at + dir + enabled.length) % enabled.length];
    refs.current[next]?.focus();
    p.onChange(p.options[next].value);
  };
  return (
    <div className="ab-seg-field">
      <span id={labelId} className={p.hideLabel ? 'sr-only' : 'ab-field-label'}>
        {p.label}
      </span>
      <div
        className={`seg ab-seg${p.block ? ' block' : ''}${p.columns ? ' cols' : ''}`}
        style={p.columns ? ({ ['--cols' as string]: p.columns } as CSSProperties) : undefined}
        role="radiogroup"
        aria-labelledby={labelId}
      >
        {p.options.map((o, i) => (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={o.value === p.value}
            tabIndex={i === focusable ? 0 : -1}
            className={o.value === p.value ? 'active' : ''}
            disabled={o.disabled || p.disabled}
            title={o.text}
            onClick={() => p.onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.value === p.value && (
              <span className="ab-seg-check" aria-hidden>
                ✓
              </span>
            )}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Native select with the app's look and a visible label. */
export function SelectField<T extends string>(p: {
  label: string;
  value: T;
  options: ChoiceOption<T>[];
  onChange(v: T): void;
  hint?: ReactNode;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="ab-select">
      <label className={p.hideLabel ? 'sr-only' : 'ab-field-label'} htmlFor={id}>
        {p.label}
      </label>
      <select
        id={id}
        className="select small ab-select-input"
        value={p.value}
        disabled={p.disabled}
        aria-describedby={p.hint ? `${id}-msg` : undefined}
        onChange={(e) => p.onChange(e.target.value as T)}
      >
        {p.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.text ?? (typeof o.label === 'string' ? o.label : o.value)}
          </option>
        ))}
      </select>
      {p.hint && (
        <div id={`${id}-msg`} className="ab-field-msgs">
          <div className="ab-msg hint">{p.hint}</div>
        </div>
      )}
    </div>
  );
}

/** A labeled on/off switch on its own row with an optional hint (uses the app's .switch look). */
export function SwitchRow(p: { label: ReactNode; checked: boolean; onChange(v: boolean): void; hint?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={`ab-switch-row${p.disabled ? ' disabled' : ''}`}>
      <label className="switch">
        <input type="checkbox" role="switch" checked={p.checked} disabled={p.disabled} aria-describedby={p.hint ? id : undefined} onChange={(e) => p.onChange(e.target.checked)} />
        <span className="switch-track" aria-hidden />
        <span className="ab-switch-label">{p.label}</span>
      </label>
      {p.hint && (
        <div id={id} className="ab-msg hint ab-switch-hint">
          {p.hint}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ sections

const openState = new Map<string, boolean>();
function readOpen(id: string, def: boolean): boolean {
  if (openState.has(id)) return openState.get(id)!;
  try {
    const v = localStorage.getItem(`kinetic.ab.section.${id}`);
    if (v === '1' || v === '0') return v === '1';
  } catch {
    /* storage can be blocked */
  }
  return def;
}

/** Collapsible section with a heading button (open state remembered per id). */
export function Section(p: { id: string; title: ReactNode; children: ReactNode; badge?: ReactNode; actions?: ReactNode; defaultOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(() => readOpen(p.id, p.defaultOpen ?? true));
  const bodyId = useId();
  const toggle = () => {
    const v = !open;
    setOpen(v);
    openState.set(p.id, v);
    try {
      localStorage.setItem(`kinetic.ab.section.${p.id}`, v ? '1' : '0');
    } catch {
      /* storage can be blocked */
    }
  };
  return (
    <section className={`ab-sec${open ? ' open' : ''}${p.className ? ` ${p.className}` : ''}`}>
      <div className="ab-sec-head">
        <h3 className="ab-sec-title">
          <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
            <svg className="ab-chev" viewBox="0 0 10 10" aria-hidden>
              <path d="M3 1.5L6.5 5 3 8.5" />
            </svg>
            <span className="ab-sec-name">{p.title}</span>
            {p.badge}
          </button>
        </h3>
        {p.actions && <div className="ab-sec-actions">{p.actions}</div>}
      </div>
      <div id={bodyId} className="ab-sec-body" hidden={!open}>
        {p.children}
      </div>
    </section>
  );
}

/** Small inline message row (never color alone: a glyph and text). */
export function Msg({ kind, children, id }: { kind: 'error' | 'warn' | 'info' | 'ok'; children: ReactNode; id?: string }) {
  const glyph = kind === 'error' ? '✕' : kind === 'warn' ? '⚠' : kind === 'ok' ? '✓' : 'i';
  return (
    <div id={id} className={`ab-msg ${kind}`}>
      <span className={kind === 'info' ? 'ab-msg-i' : undefined} aria-hidden>
        {glyph}
      </span>
      <span>{children}</span>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ name combobox

/**
 * Text input with a suggestion list (WAI-ARIA combobox, list autocomplete).  `known` = the names the robot (or the
 * project) declares; when given, a name outside it gets an "Unknown" flag with an explanation.
 */
export function NameCombo(p: {
  label: string;
  value: string;
  onChange(v: string, gesture: string): void;
  onDone?(): void;
  suggestions: string[];
  known: Set<string> | null;
  placeholder?: string;
  hideLabel?: boolean;
  autoFocus?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void;
  inputTabIndex?: number;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const inputEl = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [text, setText] = useState(p.value);
  const focused = useRef(false);
  const gesture = useFieldGesture(p.label, p.onDone);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    if (!focused.current) setText(p.value);
  }, [p.value]);
  const q = text.trim().toLowerCase();
  const items = p.suggestions.filter((s) => s !== text && (!q || s.toLowerCase().includes(q))).slice(0, 12);
  const unknown = !!p.known && !!p.value.trim() && !p.known.has(p.value);

  useLayoutEffect(() => {
    if (!open || !inputEl.current) return;
    const place = () => {
      const r = inputEl.current!.getBoundingClientRect();
      const z = cssZoomFactor();
      setPos({ left: r.left / z, top: r.bottom / z + 2, width: Math.max(r.width / z, 180) });
    };
    place();
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  const choose = (v: string) => {
    setText(v);
    setOpen(false);
    setActive(-1);
    if (v !== p.value) p.onChange(v, gesture.get());
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (items.length ? (a + 1) % items.length : -1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (items.length ? (a <= 0 ? items.length - 1 : a - 1) : -1));
    } else if (e.key === 'Enter') {
      if (open && active >= 0 && items[active]) {
        e.preventDefault();
        choose(items[active]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.stopPropagation();
        setOpen(false);
      }
    }
  };
  return (
    <div
      className="ab-combo"
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        focused.current = false;
        setOpen(false);
        setText(p.value);
        gesture.end();
      }}
    >
      <label className={p.hideLabel ? 'sr-only' : 'ab-field-label'} htmlFor={id}>
        {p.label}
      </label>
      <div className="ab-combo-row">
        <input
          id={id}
          ref={(el) => {
            inputEl.current = el;
            p.inputRef?.(el);
          }}
          className="input small ab-combo-input"
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-describedby={unknown ? `${id}-unknown` : undefined}
          value={text}
          placeholder={p.placeholder}
          autoFocus={p.autoFocus}
          tabIndex={p.inputTabIndex}
          spellCheck={false}
          autoComplete="off"
          maxLength={64}
          onChange={(e) => {
            const v = e.target.value;
            setText(v);
            setOpen(true);
            setActive(-1);
            if (v !== p.value) p.onChange(v, gesture.get());
          }}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={onKey}
        />
        {unknown && (
          <span id={`${id}-unknown`} className="ab-flag warn" title="The robot has not registered a command with this name, so nothing runs">
            <span aria-hidden>⚠</span> Unknown
          </span>
        )}
      </div>
      {open &&
        items.length > 0 &&
        pos &&
        createPortal(
          <div
            id={listId}
            role="listbox"
            aria-label={`${p.label} suggestions`}
            className="menu ab-combo-list"
            style={{ position: 'fixed', left: pos.left, top: pos.top, minWidth: pos.width }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {items.map((s, i) => (
              <div
                key={s}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`menu-item${i === active ? ' focus' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(s)}
              >
                <span className="menu-label">{s}</span>
                {p.known && !p.known.has(s) && <span className="menu-shortcut">Not on robot</span>}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
