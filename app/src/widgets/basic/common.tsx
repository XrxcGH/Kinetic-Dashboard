// Shared pieces for the basic widgets: topic / tunable pickers, value bindings, "no data" states, fitted text.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { TopicInfo, TopicType, TopicValue, TunableField } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { notify, notifyError } from '../../components/toast';

// ------------------------------------------------------------------------------------------------ settings fields

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="bw-field">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/** Text input with a list of the robot's topics (filtered by type). */
export function TopicPicker({
  value,
  onChange,
  types,
  kinds,
  placeholder,
}: {
  value: string | undefined;
  onChange(v: string): void;
  types?: TopicType[];
  kinds?: string[];
  placeholder?: string;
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
  return (
    <>
      <input
        className="input mono"
        list={id}
        value={value ?? ''}
        placeholder={placeholder ?? 'Topic name, e.g. Shooter/VelocityTps'}
        onChange={(e) => onChange(e.target.value)}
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
        className="input mono"
        list={id}
        value={value ?? ''}
        placeholder="Tunable, e.g. BioBuzzConstants.Shooter.FLYWHEEL_PIDF_P"
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
      <datalist id={id}>
        {ids.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}

export function NumberInput({ value, onChange, placeholder, step }: { value: number | undefined; onChange(v: number | undefined): void; placeholder?: string; step?: number }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => setText(value == null ? '' : String(value)), [value]);
  return (
    <input
      className="input mono"
      inputMode="decimal"
      value={text}
      step={step}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        const t = e.target.value.trim();
        if (t === '') onChange(undefined);
        else if (Number.isFinite(Number(t))) onChange(Number(t));
      }}
    />
  );
}

// ------------------------------------------------------------------------------------------------ bindings

/** Inputs can drive a writable topic OR a tunable constant. */
export type Binding = { kind: 'topic'; name: string } | { kind: 'tunable'; id: string };

export function bindingLabel(b: Binding | undefined): string {
  if (!b) return '';
  return b.kind === 'topic' ? b.name : b.id.split('.').slice(-1)[0];
}

export interface BoundValue {
  value: unknown;
  exists: boolean;
  writable: boolean;
  set(v: unknown): Promise<boolean>;
  topic?: TopicInfo;
  tunable?: TunableField;
}

export function useBinding(b: Binding | undefined): BoundValue {
  const topic = useRobot((s) => (b?.kind === 'topic' ? s.topics[b.name] : undefined));
  const topicValue = useRobot((s) => (b?.kind === 'topic' ? s.values[b.name] : undefined));
  const tunable = useRobot((s) => (b?.kind === 'tunable' ? s.tunableById[b.id] : undefined));
  const connected = useRobot((s) => s.status === 'connected');
  const exists = b?.kind === 'topic' ? topic != null || topicValue !== undefined : tunable != null;
  const writable = connected && (b?.kind === 'topic' ? !!topic?.writable : !!tunable && !tunable.readOnly);
  return {
    value: b?.kind === 'topic' ? topicValue : tunable?.value,
    exists,
    writable,
    topic,
    tunable,
    async set(v: unknown) {
      if (!b) return false;
      try {
        const st = useRobot.getState();
        const r = b.kind === 'topic' ? await st.setTopic(b.name, v as TopicValue) : await st.tune(b.id, v);
        if (!r.ok) {
          notify(r.error || 'The robot refused the value', 'err');
          return false;
        }
        return true;
      } catch (e) {
        notifyError('Could not send the value', e);
        return false;
      }
    },
  };
}

export function BindingPicker({ value, onChange, valueTypes }: { value: Binding | undefined; onChange(b: Binding): void; valueTypes: 'number' | 'boolean' | 'string' }) {
  const kind = value?.kind ?? 'topic';
  const topicTypes: TopicType[] = valueTypes === 'number' ? ['double'] : valueTypes === 'boolean' ? ['boolean'] : ['string'];
  const tunableTypes =
    valueTypes === 'number' ? ['double', 'float', 'int', 'long', 'short', 'byte'] : valueTypes === 'boolean' ? ['boolean'] : ['string', 'enum', 'char'];
  return (
    <>
      <Field label="Controls">
        <div className="seg" role="radiogroup">
          <button className={kind === 'topic' ? 'active' : ''} onClick={() => onChange({ kind: 'topic', name: value?.kind === 'topic' ? value.name : '' })}>
            A robot input topic
          </button>
          <button className={kind === 'tunable' ? 'active' : ''} onClick={() => onChange({ kind: 'tunable', id: value?.kind === 'tunable' ? value.id : '' })}>
            A tunable constant
          </button>
        </div>
      </Field>
      {kind === 'topic' ? (
        <Field label="Topic" hint="Writable topics come from Kinetic.number / toggle / text / chooser calls in the robot code.">
          <TopicPicker value={value?.kind === 'topic' ? value.name : ''} types={topicTypes} onChange={(name) => onChange({ kind: 'topic', name })} />
        </Field>
      ) : (
        <Field label="Tunable">
          <TunablePicker value={value?.kind === 'tunable' ? value.id : ''} types={tunableTypes} onChange={(id) => onChange({ kind: 'tunable', id })} />
        </Field>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ display helpers

export function NoData({ text = 'No data' }: { text?: string }) {
  return <div className="nodata bw-nodata">{text}</div>;
}

/** Font size (px) that fits `chars` characters on one line inside w x h. */
export function fitFont(w: number, h: number, chars: number, min = 11, max = 160): number {
  const byWidth = (w * 0.92) / Math.max(chars * 0.6, 1);
  const byHeight = h * 0.62;
  return Math.max(min, Math.min(max, byWidth, byHeight));
}

export function isTopicType(t: TopicInfo | undefined, ...types: TopicType[]) {
  return !!t && types.includes(t.type);
}

/** Last part of a topic name ("Shooter/VelocityTps" -> "VelocityTps"). */
export function shortName(name: string | undefined): string {
  if (!name) return '';
  const parts = name.split('/');
  return parts[parts.length - 1];
}

/** Colors for numbers against thresholds: 'ok' | 'warn' | 'err' | ''. */
export function thresholdClass(v: number, warnBelow?: number, errBelow?: number, warnAbove?: number, errAbove?: number): string {
  if (errBelow != null && v < errBelow) return 'err';
  if (errAbove != null && v > errAbove) return 'err';
  if (warnBelow != null && v < warnBelow) return 'warn';
  if (warnAbove != null && v > warnAbove) return 'warn';
  return 'ok';
}
