// Value bindings for the input widgets (a writable robot topic or a tunable constant), the binding picker, and
// "drop a topic on a blank widget to bind it" (droppable, droppableInput).  Re-exported by common.tsx.
import type { TopicInfo, TopicType, TopicValue, TunableField } from '@shared/protocol';
import type { WidgetDefinition } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { errorText } from '../../lib/text';
import { Field, Seg, TopicPicker, TunablePicker } from './form';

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
  /** true while the robot is connected (a value that exists but is not writable is then read-only). */
  connected: boolean;
  /** `drag`: the values of one slider drag share it, so only the first that fails, and a 0, shows a message. */
  set(v: unknown, drag?: { told?: boolean }): Promise<boolean>;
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
    connected,
    topic,
    tunable,
    async set(v: unknown, drag?: { told?: boolean }) {
      if (!b) return false;
      const fail = (say: () => void) => {
        if (!drag?.told || v === 0) say(); // a drag that ends at 0 can be a stop: its own failure always shows
        if (drag) drag.told = true;
        return false;
      };
      try {
        const st = useRobot.getState();
        const r = b.kind === 'topic' ? await st.setTopic(b.name, v as TopicValue) : await st.tune(b.id, v);
        if (!r.ok) return fail(() => notify(r.error || 'The robot refused the value', 'err'));
        return true;
      } catch (e) {
        return fail(() => notify(errorText(e), 'err'));
      }
    },
  };
}

/** Tooltip that explains why an input cannot be changed right now ('' when it can). */
export function lockedReason(b: BoundValue): string {
  if (b.writable) return '';
  if (!b.connected) return 'Connect to the robot to change this value.';
  if (b.tunable?.readOnly) return b.tunable.readOnlyReason || 'This tunable is read-only.';
  return 'The robot does not accept changes to this value.';
}

export function BindingPicker({ value, onChange, valueTypes }: { value: Binding | undefined; onChange(b: Binding): void; valueTypes: 'number' | 'boolean' | 'string' }) {
  const kind = value?.kind ?? 'topic';
  const topicTypes: TopicType[] = valueTypes === 'number' ? ['double'] : valueTypes === 'boolean' ? ['boolean'] : ['string'];
  const tunableTypes =
    valueTypes === 'number' ? ['double', 'float', 'int', 'long', 'short', 'byte'] : valueTypes === 'boolean' ? ['boolean'] : ['string', 'enum', 'char'];
  return (
    <>
      <Field label="Controls" group>
        <Seg
          label="What this card controls"
          value={kind}
          options={[
            { value: 'topic', label: 'A robot input topic' },
            { value: 'tunable', label: 'A tunable constant' },
          ]}
          onChange={(k) => onChange(k === 'topic' ? { kind: 'topic', name: value?.kind === 'topic' ? value.name : '' } : { kind: 'tunable', id: value?.kind === 'tunable' ? value.id : '' })}
        />
      </Field>
      {kind === 'topic' ? (
        <Field label="Topic" hint="Writable topics come from Kinetic.number / toggle / text / chooser calls in the robot code.">
          <TopicPicker value={value?.kind === 'topic' ? value.name : ''} types={topicTypes} onChange={(name) => onChange({ kind: 'topic', name })} />
        </Field>
      ) : (
        <Field label="Tunable" hint="Any constant from the Tunables page.">
          <TunablePicker value={value?.kind === 'tunable' ? value.id : ''} types={tunableTypes} onChange={(id) => onChange({ kind: 'tunable', id })} />
        </Field>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ drop to bind

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Config of a blank widget after `topic` was dropped on it: the topic's defaults fill every setting the user has not changed. */
function adopt<C>(config: C, defaults: (t?: TopicInfo) => C, topic: TopicInfo, always: string): C {
  const blank = (defaults(undefined) ?? {}) as Record<string, unknown>;
  const fresh = (defaults(topic) ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...(config as Record<string, unknown>) };
  for (const [k, v] of Object.entries(fresh)) {
    if (k === always || out[k] == null || out[k] === '' || same(out[k], blank[k])) out[k] = v;
  }
  return out as C;
}

/**
 * Lets a single-topic widget that shows nothing yet take the first fitting topic dropped on it, so "add a widget,
 * then drag a topic onto it" works.  A widget that already has a topic keeps it (the drop is refused as before).
 */
export function droppable<C extends { topic?: string }>(def: WidgetDefinition<C>): WidgetDefinition<C> {
  return {
    ...def,
    acceptTopic: (config: C, topic: TopicInfo): C | null => {
      if (config.topic || !def.fit || def.fit(topic) <= 0) return null;
      return adopt(config, (t) => def.defaultConfig(t), topic, 'topic');
    },
  };
}

/** The same for input widgets, whose target is a Binding (a robot input topic or a tunable). */
export function droppableInput<C extends { binding?: Binding }>(def: WidgetDefinition<C>): WidgetDefinition<C> {
  return {
    ...def,
    acceptTopic: (config: C, topic: TopicInfo): C | null => {
      if (bindingLabel(config.binding) || !def.fit || def.fit(topic) <= 0) return null;
      return adopt(config, (t) => def.defaultConfig(t), topic, 'binding');
    },
  };
}
