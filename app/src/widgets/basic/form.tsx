// Settings-form pieces for the basic widgets: a labeled field, a responsive field grid, a checkbox, a segmented
// control, topic and tunable pickers (datalists), and a number input.  Re-exported by common.tsx.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { TopicType } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { NumberBox } from '../../components/NumberBox';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { parseDecimal } from '../../lib/num';
import { listText } from '../../lib/text';
import { similarTopics } from '../../dashboard/topicAlias';
import { useRobotLive } from '../../dashboard/widgetEnv';

/**
 * One labeled control of a widget settings form.  `group` renders a <div role="group"> instead of a <label>; use it
 * when the control is a set of buttons or a list of rows (a <label> must wrap exactly one control).
 */
export function Field({ label, children, hint, group }: { label: string; children: ReactNode; hint?: ReactNode; group?: boolean }) {
  const body = (
    <>
      <span className="bw-field-label">{label}</span>
      {children}
      {hint && <span className="hint bw-field-hint">{hint}</span>}
    </>
  );
  return group ? (
    <div className="bw-field" role="group" aria-label={label}>
      {body}
    </div>
  ) : (
    <label className="bw-field">{body}</label>
  );
}

/** Responsive grid for short fields (two or more per row when the dialog is wide enough). */
export function FieldGrid({ children }: { children: ReactNode }) {
  return <div className="bw-form-grid">{children}</div>;
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange(v: boolean): void; children: ReactNode }) {
  return (
    <label className="checkbox bw-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Segmented control (one of a few options) with radio semantics. */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange(v: T): void; label: string }) {
  return (
    <div className="seg bw-seg" role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeyDown(e, options.map((o) => o.value), value, onChange)}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={rovingTabIndex(options.map((x) => x.value), value, i)}
          className={value === o.value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text input with a list of the robot's topics (filtered by type).  A name the robot does not send gets a note under it. */
export function TopicPicker({
  value,
  onChange,
  types,
  kinds,
  placeholder,
  ariaLabel,
}: {
  value: string | undefined;
  onChange(v: string): void;
  types?: TopicType[];
  kinds?: string[];
  placeholder?: string;
  ariaLabel?: string;
}) {
  const topics = useRobot((s) => s.topics);
  const id = useId();
  const names = useMemo(
    () =>
      Object.values(topics)
        .filter((t) => (!types || types.includes(t.type)) && (!kinds || (t.kind && kinds.includes(t.kind))))
        .map((t) => t.name)
        .sort(),
    [topics, types, kinds],
  );
  const typed = (value ?? '').trim();
  const live = useRobotLive();
  const unknown = useRobot((s) => live && s.topicsListed && !!typed && !(typed in s.topics) && s.values[typed] === undefined);
  const near = useMemo(() => (unknown ? similarTopics(typed, names) : []), [unknown, typed, names]);
  return (
    <>
      <input
        className="input mono bw-picker"
        list={id}
        aria-describedby={unknown ? `${id}-note` : undefined}
        value={value ?? ''}
        placeholder={placeholder ?? 'Topic name, such as Drive/Heading'}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        aria-label={ariaLabel}
      />
      <datalist id={id}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {unknown && (
        <span id={`${id}-note`} className="hint bw-topic-note">
          The robot does not send "{typed}" now. {near.length ? `Did you mean ${listText(near, 'or')}?` : 'Check the spelling, or run the OpMode that sends it.'}
        </span>
      )}
    </>
  );
}

/** Text input with a list of tunable ids (filtered by type). */
export function TunablePicker({ value, onChange, types }: { value: string | undefined; onChange(v: string): void; types?: string[] }) {
  const byId = useRobot((s) => s.tunableById);
  const id = useId();
  const ids = useMemo(
    () =>
      Object.values(byId)
        .filter((f) => !types || types.includes(f.type))
        .map((f) => f.id)
        .sort(),
    [byId, types],
  );
  return (
    <>
      <input
        className="input mono bw-picker"
        list={id}
        value={value ?? ''}
        placeholder="Tunable, such as Constants.Arm.kP"
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
      <datalist id={id}>
        {ids.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}

export function NumberInput({
  value,
  onChange,
  placeholder,
  min,
  max,
  step,
  ariaLabel,
}: {
  value: number | undefined;
  onChange(v: number | undefined): void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => setText(value == null ? '' : String(value)), [value]);
  return (
    <NumberBox
      className="input mono bw-picker"
      text={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onText={(t) => {
        setText(t);
        const v = parseDecimal(t);
        if (t.trim() === '') onChange(undefined);
        else if (Number.isFinite(v)) onChange(v);
      }}
      onBlur={() => setText(value == null ? '' : String(value))}
    />
  );
}

/** The threshold limits a number widget can carry (each one optional). */
export interface ThresholdCfg {
  warnBelow?: number;
  errBelow?: number;
  warnAbove?: number;
  errAbove?: number;
}

/** "Amber below" and "Red below" (and, with `above`, "Amber above" and "Red above") in one field grid. */
export function ThresholdFields({ config, setConfig, above }: { config: ThresholdCfg; setConfig(patch: ThresholdCfg): void; above?: boolean }) {
  return (
    <FieldGrid>
      <Field label="Amber below">
        <NumberInput value={config.warnBelow} onChange={(warnBelow) => setConfig({ warnBelow })} />
      </Field>
      <Field label="Red below">
        <NumberInput value={config.errBelow} onChange={(errBelow) => setConfig({ errBelow })} />
      </Field>
      {above && (
        <>
          <Field label="Amber above">
            <NumberInput value={config.warnAbove} onChange={(warnAbove) => setConfig({ warnAbove })} />
          </Field>
          <Field label="Red above">
            <NumberInput value={config.errAbove} onChange={(errAbove) => setConfig({ errAbove })} />
          </Field>
        </>
      )}
    </FieldGrid>
  );
}
