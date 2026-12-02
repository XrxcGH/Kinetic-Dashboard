// Shared pieces for the basic widgets: settings-form helpers, topic / tunable pickers, value bindings, the shared
// empty / waiting state (WidgetState), text fitting, and the labeled tick scale used by the bar, voltage, and slider
// widgets.
//
// ---------------------------------------------------------------------------------------------------------------
// USAGE NOTE: empty and waiting states (every widget, basic or special, uses these the same way)
//
//   import { WidgetState, TopicState, useTopicState } from '../basic/common';
//
//   1. A widget that shows ONE topic (or a few) asks which state it is in, BEFORE any early return (it is a hook):
//        const v = useThrottledTopic(config.topic);
//        const st = useTopicState(config.topic, v !== undefined);   // null = draw the value
//        if (st) return <TopicState kind={st} topic={config.topic} />;
//      The kinds it returns:  'unbound' (no topic chosen)  'offline' (no robot and no replay)
//      'waiting' (connected, no value yet; shown only after 300 ms)  'missing' (the robot's full topic list arrived
//      and this topic is not in it).  'missing' and 'unbound' get a "Choose topic" button that opens the settings.
//   2. Anything else uses WidgetState directly:
//        <WidgetState kind="empty" title="No messages yet" hint="..." icon="list" />
//        <WidgetState kind="clear" title="All clear" />            <WidgetState kind="error" title="Camera not available" />
//        <WidgetState kind="offline" compact title="Connect to the robot to run OpModes." />   (one-row status line)
//        <WidgetState kind="waiting" overlay />   over a ghost drawing (graphs); its parent needs position: relative
//                                                  and the class ws-host (so the offline dim skips it).
//      Props: kind, title?, hint?, icon? (StateIconName), action? ({ label, onClick, icon? } | null = none),
//      compact? (always one row), overlay?.  Text: sentence case, no trailing period on titles, a full sentence for
//      hints.  Never pass emoji or text glyphs as icons: pick a StateIconName (or add one to STATE_ICONS below).
//   3. Size: the state fills its box and adapts with container queries (tile only, one row, medium, large); give it
//      the widget's whole content box (height: 100%) and it never clips.  Do not add your own padding around it.
//   NoData and Unbound remain as thin wrappers for older call sites.
// ---------------------------------------------------------------------------------------------------------------
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { TopicInfo, TopicType, TopicValue, TunableField } from '@shared/protocol';
import type { WidgetDefinition } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useOpenSettings } from '../../dashboard/widgetEnv';
import { notify, notifyError } from '../../components/toast';
import { cssVar } from '../../lib/theme';
import { rovingKeyDown, rovingTabIndex } from '../../components/pickers';
import './basic.css';
import { SCALE_H, SCALE_H_TICKS, TICK_FONT, TICK_LEN, pickLabelSet, placeScaleLabels, scaleAlong, scaleRun, scaleWidth, tickLabels } from './ticks';

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------------------------------------------ settings fields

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

/** Text input with a list of the robot's topics (filtered by type). */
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
  return (
    <>
      <input
        className="input mono bw-picker"
        list={id}
        value={value ?? ''}
        placeholder={placeholder ?? 'Topic name, e.g. Drive/Heading'}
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
        placeholder="Tunable, e.g. Constants.Arm.kP"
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
  step,
  ariaLabel,
}: {
  value: number | undefined;
  onChange(v: number | undefined): void;
  placeholder?: string;
  step?: number;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => setText(value == null ? '' : String(value)), [value]);
  return (
    <input
      className="input mono bw-picker"
      inputMode="decimal"
      value={text}
      step={step}
      placeholder={placeholder}
      aria-label={ariaLabel}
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
  /** true while the robot is connected (a value that exists but is not writable is then read-only). */
  connected: boolean;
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
    connected,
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
          label="What this widget controls"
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

// ------------------------------------------------------------------------------------------------ empty states

// Line icons for the states (16 px grid, currentColor, the same stroke style as the dashboard's DashIcon set).  They
// are decorative: the state's title is real text next to them.
const IS = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const IF = { fill: 'currentColor', stroke: 'none' } as const;

const STATE_ICONS = {
  /** No robot connection: Wi-Fi with a slash. */
  offline: (
    <>
      <path {...IS} d="M2.6 6.3a8 8 0 0 1 3-1.8M13.4 6.3a8 8 0 0 0-3.9-2.1M4.9 8.9a4.7 4.7 0 0 1 2-1.2M11.1 8.9a4.7 4.7 0 0 0-1-.7" />
      <circle {...IF} cx="8" cy="11.6" r="1.1" />
      <path {...IS} strokeWidth={1.8} d="M3 2.6l10 10.8" />
    </>
  ),
  /** Connected, waiting for a value: a pulse line. */
  waiting: <path {...IS} d="M1.8 8.4h2.5l1.5-3.6 2.6 7 1.7-4.6 1 1.2h3" />,
  /** The robot does not publish it: a magnifier that found nothing. */
  missing: (
    <>
      <circle {...IS} cx="7" cy="7" r="4.4" />
      <path {...IS} strokeWidth={1.8} d="M10.3 10.3l3.3 3.3M5.4 5.4l3.2 3.2M8.6 5.4L5.4 8.6" />
    </>
  ),
  plus: <path {...IS} strokeWidth={1.9} d="M8 3.4v9.2M3.4 8h9.2" />,
  list: <path {...IS} d="M5.6 4h7.6M5.6 8h7.6M5.6 12h7.6M2.8 4h.01M2.8 8h.01M2.8 12h.01" />,
  checkCircle: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.9" />
      <path {...IS} strokeWidth={1.8} d="M5.3 8.2l1.9 1.9 3.6-3.9" />
    </>
  ),
  warning: (
    <>
      <path {...IS} d="M8 2.6l5.8 10.2H2.2z" />
      <path {...IS} strokeWidth={1.8} d="M8 6.6v3" />
      <circle {...IF} cx="8" cy="11.3" r="0.85" />
    </>
  ),
  help: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.8" />
      <path {...IS} d="M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.4-.9.8-.9 1.4" />
      <circle {...IF} cx="8" cy="11.3" r="0.9" />
    </>
  ),
  gear: (
    <>
      <circle {...IS} cx="8" cy="8" r="2.1" />
      <path {...IS} d="M8 1.9v1.6M8 12.5v1.6M1.9 8h1.6M12.5 8h1.6M3.7 3.7l1.1 1.1M11.2 11.2l1.1 1.1M12.3 3.7l-1.1 1.1M4.8 11.2l-1.1 1.1" />
    </>
  ),
  refresh: <path {...IS} d="M13 8a5 5 0 1 1-1.47-3.53L13 5.8M13 3v2.8h-2.8" />,
  chart: <path {...IS} d="M2.6 2.6v9.5a1.3 1.3 0 0 0 1.3 1.3h9.5M5.2 10.2l2.4-3.3 2.1 1.8 3.1-4.3" />,
  camera: (
    <>
      <path {...IS} d="M2 5.9a1.4 1.4 0 0 1 1.4-1.4h1.5l1-1.6h4.2l1 1.6h1.5A1.4 1.4 0 0 1 14 5.9v5.6a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.5z" />
      <circle {...IS} cx="8" cy="8.5" r="2.3" />
    </>
  ),
  battery: (
    <>
      <rect {...IS} x="1.8" y="4.8" width="10.8" height="6.4" rx="1.5" />
      <path {...IS} d="M14.3 7v2" />
    </>
  ),
  robot: (
    <>
      <rect {...IS} x="2.8" y="5.4" width="10.4" height="7.8" rx="1.8" />
      <path {...IS} d="M8 5.4V3M5.9 11h4.2M1.3 8.6v2M14.7 8.6v2" />
      <circle {...IF} cx="8" cy="2.5" r="0.95" />
      <circle {...IF} cx="5.9" cy="8.5" r="0.95" />
      <circle {...IF} cx="10.1" cy="8.5" r="0.95" />
    </>
  ),
  bell: <path {...IS} d="M4.2 11.2V7.4a3.8 3.8 0 0 1 7.6 0v3.8l1.2 1.4H3zM6.6 13.8a1.5 1.5 0 0 0 2.8 0" />,
  /** Telemetry or any stream of lines from the robot. */
  telemetry: (
    <>
      <rect {...IS} x="2" y="2.8" width="12" height="10.4" rx="1.8" />
      <path {...IS} d="M4.8 6.2h2.4M8.8 6.2h2.4M4.8 9.6h2.4M8.8 9.6h1.6" />
    </>
  ),
  sliders: <path {...IS} d="M3 4.6h5.4M11.4 4.6H13M3 11.4h1.6M7.6 11.4H13M9.9 3v3.2M6.1 9.8V13" />,
  target: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.6" />
      <circle {...IS} cx="8" cy="8" r="2.2" />
    </>
  ),
  field: (
    <>
      <rect {...IS} x="2.4" y="2.4" width="11.2" height="11.2" rx="1.6" />
      <path {...IS} d="M6.1 2.4v11.2M9.9 2.4v11.2M2.4 6.1h11.2M2.4 9.9h11.2" />
    </>
  ),
  gauge: <path {...IS} d="M3 11.6a5.6 5.6 0 1 1 10 0M8 9.4l2.6-3" />,
  play: <path {...IF} d="M4.6 3.2a.7.7 0 0 1 1.06-.6l7 4.8a.7.7 0 0 1 0 1.2l-7 4.8a.7.7 0 0 1-1.06-.6z" />,
  toggle: (
    <>
      <rect {...IS} x="1.8" y="4.6" width="12.4" height="6.8" rx="3.4" />
      <circle {...IF} cx="10.8" cy="8" r="2" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type StateIconName = keyof typeof STATE_ICONS;

export function isStateIconName(s: unknown): s is StateIconName {
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(STATE_ICONS, s);
}

/** One state icon (decorative). */
export function StateIcon({ name, size = 16, className }: { name: StateIconName; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {STATE_ICONS[name]}
    </svg>
  );
}

/**
 * offline  the app is not connected to a robot and not replaying     "Waiting for the robot"
 * waiting  connected, the topic exists (or may still come), no value  "No value yet" (shown after 300 ms)
 * missing  connected, the full topic list arrived, topic not in it   "<name> isn't published"
 * unbound  no topic chosen                                            "Choose a topic"
 * empty    a list with nothing in it yet                              "No messages yet"
 * clear    a good empty (no alerts)                                   "All clear"
 * error    something failed (stream, parse error, wrong type)
 */
export type WidgetStateKind = 'offline' | 'waiting' | 'missing' | 'unbound' | 'empty' | 'clear' | 'error';

export interface WidgetStateAction {
  label: string;
  onClick(): void;
  icon?: StateIconName;
}

export interface WidgetStateProps {
  kind: WidgetStateKind;
  /** Short, sentence case, no period.  Default per kind. */
  title?: string;
  /** One or two sentences: what to do.  Shown on large cards; elsewhere it is the tooltip and the accessible description. */
  hint?: string;
  icon?: StateIconName;
  /**
   * A small button under the hint.  Default: "Choose topic" (opens the widget's settings) for 'unbound' and 'missing'
   * when the widget is on a dashboard card.  null = no button.
   */
  action?: WidgetStateAction | null;
  /** Always the one-row form (tile and title), for a status line under other content. */
  compact?: boolean;
  /** Absolutely positioned over a ghost drawing (graphs).  The parent needs position: relative (class ws-host). */
  overlay?: boolean;
  className?: string;
}

const STATE_TITLE: Record<WidgetStateKind, string> = {
  offline: 'Waiting for the robot',
  waiting: 'No value yet',
  missing: "This topic isn't published",
  unbound: 'Choose a topic',
  empty: 'Nothing here yet',
  clear: 'All clear',
  error: 'Something went wrong',
};

const STATE_HINT: Partial<Record<WidgetStateKind, string>> = {
  offline: 'Connect to the robot, or replay a recording.',
  waiting: 'Connected. The value shows here as soon as the robot sends it.',
  missing: 'It appears when the robot code publishes it, usually once an OpMode runs. Choose another topic, or remove this card.',
  unbound: 'Drop a topic here, or choose one in the settings.',
};

const STATE_ICON: Record<WidgetStateKind, StateIconName> = {
  offline: 'offline',
  waiting: 'waiting',
  missing: 'missing',
  unbound: 'plus',
  empty: 'list',
  clear: 'checkCircle',
  error: 'warning',
};

const NO_LIBRARY_HINT = 'The robot answers, but its code has no Kinetic library. Install it from Code & Deploy, then deploy.';

/** How long a 'waiting' state stays invisible, so a value that arrives right after connecting causes no flash. */
const WAITING_DELAY_MS = 300;

/**
 * The shared empty / waiting state of every widget: a rounded icon tile tinted by kind, a title, a hint, and an
 * optional action, centered (a little above the middle) and sized to the box with container queries.  See the usage
 * note at the top of this file.
 */
export function WidgetState({ kind, title, hint, icon, action, compact, overlay, className }: WidgetStateProps) {
  const openSettings = useOpenSettings();
  // 'waiting' appears only WAITING_DELAY_MS after it began (also after a switch from 'offline' at connect); any other
  // kind shows right away.  The kind that finished its delay is remembered, so a switch never flashes for a frame.
  const [settled, setSettled] = useState<WidgetStateKind | null>(kind === 'waiting' ? null : kind);
  useEffect(() => {
    if (kind !== 'waiting') {
      setSettled(kind);
      return;
    }
    const timer = window.setTimeout(() => setSettled('waiting'), WAITING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [kind]);

  // The robot answers but its code has no Kinetic library (store.noLibrary): offline cards say so instead of waiting.
  const noLib = useRobot((s) => kind === 'offline' && s.noLibrary && s.status !== 'connected' && s.source !== 'replay');
  const t = title ?? (noLib ? "Kinetic isn't in the robot's code" : STATE_TITLE[kind]);
  const h = hint ?? (noLib && title === undefined ? NO_LIBRARY_HINT : STATE_HINT[kind]);
  const act =
    action === null
      ? null
      : action ?? ((kind === 'unbound' || kind === 'missing') && openSettings ? { label: 'Choose topic', onClick: openSettings, icon: 'gear' as const } : null);
  const live = kind === 'offline' || kind === 'waiting';
  const cls = ['ws', `ws-${kind}`, compact ? 'ws-compact' : '', overlay ? 'ws-overlay' : '', className ?? ''].filter(Boolean).join(' ');

  // Before the delay ends the box keeps its place but shows nothing (and says nothing).
  if (kind === 'waiting' && settled !== 'waiting') return <div className={`${cls} ws-pending`} aria-hidden />;

  // The title and the hint are always real text: where the card is too small to show them they are visually hidden
  // (still read out) and the tooltip carries them.
  return (
    <div className={cls} role={live ? 'status' : undefined} aria-live={live ? 'polite' : undefined}>
      <div className="ws-in" title={h ? `${t}\n${h}` : t}>
        <span className="ws-tile" aria-hidden>
          <StateIcon name={icon ?? STATE_ICON[kind]} className="ws-icon" />
        </span>
        <span className="ws-title">{t}</span>
        {h && <span className="ws-hint">{h}</span>}
        {act && (
          <button
            type="button"
            className="btn small ws-act"
            onClick={(e) => {
              e.stopPropagation();
              act.onClick();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            title={act.label}
          >
            <StateIcon name={act.icon ?? 'gear'} size={14} />
            <span className="ws-act-label">{act.label}</span>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Which state a widget that draws `topics` shows instead of its value (null = draw the value).  Call it before any
 * early return.  `hasValue` is whether the widget has something to draw.  Several topics: 'missing' only when none of
 * them is published, 'unbound' only when none is chosen.
 */
export function useTopicState(topics: string | readonly (string | undefined)[] | undefined, hasValue: boolean): WidgetStateKind | null {
  const names = (Array.isArray(topics) ? topics : [topics]).filter((n): n is string => !!n);
  const key = names.join('\n');
  const live = useRobot((s) => s.status === 'connected' || s.source === 'replay');
  const listed = useRobot((s) => s.topicsListed);
  const known = useRobot((s) => (key ? key.split('\n').some((n) => n in s.topics || s.values[n] !== undefined) : false));
  if (names.length === 0) return 'unbound';
  if (hasValue) return null;
  if (!live) return 'offline';
  if (listed && !known) return 'missing';
  return 'waiting';
}

/**
 * true while an OpMode is active or after one ran on this connection.  Many topics only appear once an OpMode creates
 * them, so before that a missing topic is "not published yet" rather than "not published".
 */
export function useOpModeSeen(): boolean {
  return useRobot((s) => {
    const n = s.opModeState?.name;
    return !!n && !n.startsWith('$');
  });
}

/** WidgetState for a topic-based widget, with the topic's name in the words. */
export function TopicState({ kind, topic, ...rest }: { kind: WidgetStateKind; topic?: string } & Omit<WidgetStateProps, 'kind'>) {
  const opModeSeen = useOpModeSeen();
  const short = shortName(topic) || 'This topic';
  if (kind === 'unbound') return <Unbound {...rest} />;
  if (kind === 'missing')
    return (
      <WidgetState
        kind="missing"
        title={opModeSeen ? `${short} isn't published` : `${short} isn't published yet`}
        hint={`${topic ?? 'This topic'} appears when the robot code publishes it, usually once an OpMode runs. Choose another topic, or remove this card.`}
        {...rest}
      />
    );
  if (kind === 'waiting')
    return <WidgetState kind="waiting" hint={`Connected. ${short} shows here as soon as the robot sends it, usually once an OpMode runs.`} {...rest} />;
  if (kind === 'offline') return <WidgetState kind="offline" hint={`Connect to the robot, or replay a recording, to see ${short}.`} {...rest} />;
  return <WidgetState kind={kind} {...rest} />;
}

/** Older call sites: a friendly empty state (kind 'empty' unless given).  `icon` must be a StateIconName to show. */
export function NoData({ text, icon, hint, kind = 'empty', action }: { text?: string; icon?: string; hint?: string; kind?: WidgetStateKind; action?: WidgetStateAction | null }) {
  return <WidgetState kind={kind} title={text} hint={hint} icon={isStateIconName(icon) ? icon : undefined} action={action} />;
}

/** Empty state of a widget that has nothing to show yet because no topic (or tunable) was chosen. */
export function Unbound({
  what = 'a topic',
  droppable = true,
  title,
  hint,
  ...rest
}: { what?: string; droppable?: boolean } & Omit<WidgetStateProps, 'kind'>) {
  const openSettings = useOpenSettings();
  const isTopic = /topic/.test(what);
  return (
    <WidgetState
      kind="unbound"
      title={title ?? `Choose ${what}`}
      hint={hint ?? (droppable ? 'Drop a topic here, or choose one in the settings.' : 'Choose it in the settings of this widget.')}
      action={rest.action !== undefined ? rest.action : openSettings ? { label: isTopic ? 'Choose topic' : 'Open settings', onClick: openSettings, icon: 'gear' } : null}
      {...rest}
    />
  );
}

// ------------------------------------------------------------------------------------------------ fitting text

/** Font size (px) that fits `chars` characters on one line inside w x h. */
export function fitFont(w: number, h: number, chars: number, min = 11, max = 160): number {
  const byWidth = (w * 0.92) / Math.max(chars * 0.6, 1);
  const byHeight = h * 0.62;
  return Math.max(min, Math.min(max, byWidth, byHeight));
}

/** Estimated width of one line of text in em (0.6 em per character in the mono face; a per-glyph guess otherwise). */
export function emWidth(text: string, mono = false): number {
  if (mono) return text.length * 0.6;
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') w += 0.28;
    else if (/[A-Z0-9mwMW@#%&✓✕]/.test(ch)) w += 0.69;
    else if (/[iljtfI.,:;'|!·]/.test(ch)) w += 0.32;
    else w += 0.57;
  }
  return w;
}

/** Font size (px) for a line that is `em` wide (in em) inside w x h; `line` is the line height as a multiple. */
export function fitSize(w: number, h: number, em: number, min = 11, max = 160, line = 1.2): number {
  return Math.max(min, Math.min(max, (w * 0.96) / Math.max(em, 0.5), h / line));
}

// ------------------------------------------------------------------------------------------------ measuring text

/** The three faces of the app, by their CSS token. */
export type Face = 'head' | 'ui' | 'mono';
const FACE_VAR: Record<Face, string> = { head: '--font-head', ui: '--font-ui', mono: '--font-mono' };
const FACE_FALLBACK: Record<Face, string> = {
  head: "Archivo, Inter, 'Segoe UI', sans-serif",
  ui: "Inter, 'Segoe UI', system-ui, sans-serif",
  mono: "'Spline Sans Mono', Consolas, monospace",
};
const emCache = new Map<string, number>();
const familyCache = new Map<Face, string>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
let fontsVersion = 0;
const fontListeners = new Set<() => void>();

/** A web font finished loading: measurements taken with a fallback face are stale. */
function fontsChanged() {
  emCache.clear();
  familyCache.clear();
  fontsVersion++;
  fontListeners.forEach((l) => l());
}
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener?.('loadingdone', fontsChanged);
  void document.fonts.ready?.then(fontsChanged);
}
function subscribeFonts(l: () => void) {
  fontListeners.add(l);
  return () => {
    fontListeners.delete(l);
  };
}

/** Re-renders the caller when a web font finished loading (call it in components that use measureEm). */
export function useFontsVersion(): number {
  return useSyncExternalStore(subscribeFonts, () => fontsVersion);
}

/**
 * Width of one line of `text` in em, measured with the real face (Archivo, Inter, or Spline Sans Mono) at `weight`,
 * plus `letterSpacing` em per character.  Cached; the cache empties when a web font loads (see useFontsVersion).
 */
export function measureEm(text: string, face: Face = 'ui', weight = 400, letterSpacing = 0): number {
  const key = `${face}|${weight}|${letterSpacing}|${text}`;
  const hit = emCache.get(key);
  if (hit !== undefined) return hit;
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  let em: number;
  if (measureCtx) {
    let family = familyCache.get(face);
    if (family === undefined) {
      family = cssVar(FACE_VAR[face]) || FACE_FALLBACK[face];
      familyCache.set(face, family);
    }
    measureCtx.font = `${weight} 100px ${family}`;
    em = measureCtx.measureText(text).width / 100;
  } else {
    em = emWidth(text, face === 'mono');
  }
  em += letterSpacing * [...text].length;
  // Live text values pass through here too: keep the cache bounded.
  if (emCache.size > 2000) emCache.clear();
  emCache.set(key, em);
  return em;
}

export interface WrapFit {
  /** Largest font (px) that fits; below `min` means the text does not fit even when wrapped. */
  font: number;
  lines: number;
}

/**
 * Largest font (px) for `text` in a box `width` x `height` px when it may wrap at spaces.  `extraW` is the width (in
 * em) beside every line (an icon and its gap), `extraH` the height (in em) above the lines (an icon), and `lineH` the
 * line height.  One line wins unless wrapping makes the text more than 15 % larger.  The line count assumes the same
 * greedy breaking the browser does; at the returned size the real line is never narrower than the one assumed.
 */
export function fitWrapped(
  text: string,
  opts: { face: Face; weight: number; letterSpacing?: number; width: number; height: number; extraW?: number; extraH?: number; lineH?: number; max?: number },
): WrapFit {
  const { face, weight, letterSpacing = 0, width, height, extraW = 0, extraH = 0, lineH = 1.2, max = 160 } = opts;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) words.push(text || ' ');
  const wEm = words.map((w) => measureEm(w, face, weight, letterSpacing));
  const space = measureEm(' ', face, weight, letterSpacing);
  const longest = Math.max(...wEm);
  const greedy = (limit: number) => {
    let n = 1;
    let line = wEm[0];
    for (let j = 1; j < wEm.length; j++) {
      if (line + space + wEm[j] <= limit + 1e-6) line += space + wEm[j];
      else {
        n++;
        line = wEm[j];
      }
    }
    return n;
  };
  // Candidate line widths: every run of consecutive words (a short label has only a few).
  const cands = new Set<number>();
  if (wEm.length > 16) {
    cands.add(wEm.reduce((a, b) => a + b, 0) + space * (wEm.length - 1));
    cands.add(longest);
  } else {
    for (let i = 0; i < wEm.length; i++) {
      let run = 0;
      for (let j = i; j < wEm.length; j++) {
        run += (j > i ? space : 0) + wEm[j];
        if (run >= longest) cands.add(run);
      }
    }
  }
  let best: WrapFit = { font: 0, lines: 1 };
  let bestScore = -1;
  for (const w of cands) {
    const lines = greedy(w);
    const font = Math.min(max, width / Math.max(w + extraW, 0.5), height / (lines * lineH + extraH));
    const score = font * (lines === 1 ? 1.15 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = { font, lines };
    }
  }
  return best;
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

/**
 * Text color token that stays readable on a user-chosen "#RRGGBB" fill: the light or the dark "on" color, whichever
 * has the higher contrast.  undefined when the color is not a hex color.
 */
export function readableOn(color: string | undefined): string | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec((color ?? '').trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // Contrast against the light text (luminance about 0.95) and the dark text (about 0.01).
  return 1.0 / (lum + 0.05) >= (lum + 0.05) / 0.06 ? 'var(--on-stop)' : 'var(--on-warn)';
}

// ------------------------------------------------------------------------------------------------ tick scale

// The scale's numbers and label geometry live in ticks.ts (pure, unit-tested); TickScale draws from them.
export { SCALE_H, SCALE_H_TICKS, scaleWidth, tickLabel, tickLabels } from './ticks';

/**
 * A scale with five labeled major ticks (min ... max) and minor ticks between them.  A horizontal scale sits under a
 * bar or slider of the same length; a vertical scale sits to the right of a vertical bar (min at the bottom).
 * `reverse` swaps the ends; `inset` keeps the first and last tick that many px inside the ends (a track border, or
 * half a slider thumb).  Labels drop to three, two, or none when they do not fit.
 */
export function TickScale({
  min,
  max,
  length,
  vertical = false,
  reverse = false,
  labels = true,
  inset = 0,
}: {
  min: number;
  max: number;
  length: number;
  vertical?: boolean;
  reverse?: boolean;
  labels?: boolean;
  inset?: number;
}) {
  const run = scaleRun(length, inset);
  if (!(run >= 10)) return null;
  const texts = tickLabels(min, max);
  const geo = { length, vertical, reverse, inset };
  // Every label is checked where it is drawn (end labels hug the ends), so neighbors never touch.
  const placed = placeScaleLabels(texts, geo);
  const shown = labels ? pickLabelSet(placed.map((l) => l.box)) : [];
  const seg = run / 4;
  const sub = seg >= 44 ? 5 : seg >= 16 ? 2 : 1;
  const total = 4 * sub;
  const ticks = Array.from({ length: total + 1 }, (_, i) => ({ p: scaleAlong(i / total, geo), major: i % sub === 0 }));

  if (vertical) {
    return (
      <svg className="bw-ticks" width={scaleWidth(min, max, labels)} height={length} aria-hidden focusable="false">
        {ticks.map((t, i) => (
          <line key={i} className={t.major ? 'major' : 'minor'} x1={0} x2={t.major ? TICK_LEN : TICK_LEN * 0.55} y1={t.p} y2={t.p} />
        ))}
        {shown.map((i) => (
          <text key={i} className="mono" x={placed[i].x} y={placed[i].y} fontSize={TICK_FONT} dominantBaseline="central">
            {texts[i]}
          </text>
        ))}
      </svg>
    );
  }
  return (
    <svg className="bw-ticks" width={length} height={shown.length ? SCALE_H : SCALE_H_TICKS} aria-hidden focusable="false">
      {ticks.map((t, i) => (
        <line key={i} className={t.major ? 'major' : 'minor'} x1={t.p} x2={t.p} y1={0} y2={t.major ? TICK_LEN : TICK_LEN * 0.55} />
      ))}
      {shown.map((i) => (
        <text key={i} className="mono" x={placed[i].x} y={placed[i].y} fontSize={TICK_FONT} textAnchor={placed[i].anchor}>
          {texts[i]}
        </text>
      ))}
    </svg>
  );
}
