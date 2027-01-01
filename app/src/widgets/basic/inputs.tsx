// Input widgets: number slider, number input, toggle switch, toggle button, text input, chooser (dropdown),
// chooser (buttons), button, preset button, and the tunable editor.  Inputs drive a writable robot topic
// (Kinetic.number / toggle / text / chooser / button) or a tunable constant.  Also exports the parts the Robot inputs
// card (widgets/special/InputGroupWidget.tsx) reuses: RobotButton, RangeSlider, and resolveSliderRange.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TopicInfo, TunableField } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useOpenSettings, useTextSendButton, useThrottledTopic } from '../../dashboard/widgetEnv';
import { formatNumber, formatValue } from '../../lib/format';
import { Switch } from '../../components/Switch';
import { TunableEditor } from '../../components/tunables/TunableEditor';
import { declaredStep, tunableRange } from '../../components/tunables/tunableMeta';
import { scalarParser } from '../../components/tunables/values';
import { notify, notifyError } from '../../components/toast';
import { OptionMark } from '../../components/AllianceMark';
import {
  BindingPicker,
  Check,
  Field,
  FieldGrid,
  NumberInput,
  SCALE_H,
  SCALE_H_TICKS,
  TickScale,
  TopicPicker,
  MissingState,
  TunablePicker,
  Unbound,
  WidgetState,
  bindingLabel,
  clamp,
  droppable,
  droppableInput,
  emWidth,
  fitSize,
  lockedReason,
  shortName,
  tickLabel,
  useBinding,
  useEnterEscHint,
  type Binding,
} from './common';

function bindingFromTopic(t?: TopicInfo): Binding {
  return { kind: 'topic', name: t?.name ?? '' };
}

/**
 * State of an input that cannot be used right now: 'offline' (no robot), 'waiting' (connected, the robot's list of
 * topics or tunables has not arrived yet), or 'missing' (the list arrived without it, with "Choose topic").  Never
 * "Waiting for the robot" while connected.
 */
function Missing({ binding }: { binding: Binding }) {
  const connected = useRobot((s) => s.status === 'connected');
  const topicsListed = useRobot((s) => s.topicsListed);
  const tunablesListed = useRobot((s) => s.tunables.length > 0);
  const openSettings = useOpenSettings();
  const name = bindingLabel(binding);
  const full = binding.kind === 'topic' ? binding.name : binding.id;
  if (!connected) return <WidgetState kind="offline" hint={`Connect to the robot, or replay a recording, to use ${name}.`} />;
  const listed = binding.kind === 'topic' ? topicsListed : tunablesListed;
  if (!listed) return <WidgetState kind="waiting" hint={`Connected. ${name} shows here as soon as the robot lists it.`} />;
  return binding.kind === 'topic' ? (
    <MissingState topic={full} writable />
  ) : (
    <WidgetState
      kind="missing"
      title={`${name} isn't on the robot`}
      hint={`${full} is not one of the robot's tunables. Choose another one in the settings, or remove this card.`}
      action={openSettings ? { label: 'Choose tunable', onClick: openSettings, icon: 'gear' } : null}
    />
  );
}

/** Small spinner in the top right corner of a widget while a value travels to the robot (no layout shift). */
function Sending({ on }: { on: boolean }) {
  return on ? <span className="spinner bw-sending" role="status" aria-label="Sending to the robot" /> : null;
}

// ------------------------------------------------------------------------------------------------ slider range

/** A slider's range: both bounds finite with max above min, and a step above 0. */
export interface SliderRange {
  min: number;
  max: number;
  step: number;
}

/** Range settings a card can save (the number slider's config, a Robot inputs row). */
export interface RangeCfg {
  min?: number;
  max?: number;
  step?: number;
  divisions?: number;
}

type RangeMeta = { min?: unknown; max?: unknown; step?: unknown } | undefined;

const finiteNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const positive = (n: unknown): n is number => finiteNum(n) && n > 0;

/**
 * The range of a number slider.  Each bound comes from the first source that has it: the
 * card's config, then the bound tunable (its declared @KineticTunable range only), then the topic's meta.min / max.
 * The step: the config's step, then its divisions, then the tunable's declared step (1 for a declared whole number),
 * then meta.step, else 1/100 of the range.  null when no source gives both bounds with max above min.
 */
export function resolveSliderRange(cfg: RangeCfg | undefined, tunable?: TunableField, meta?: RangeMeta): SliderRange | null {
  const c = cfg ?? {};
  const t = tunable ? tunableRange(tunable) : {};
  const min = [c.min, t.min, meta?.min].find(finiteNum);
  const max = [c.max, t.max, meta?.max].find(finiteNum);
  if (min === undefined || max === undefined || !(max > min)) return null;
  const divisions = positive(c.divisions) ? (max - min) / c.divisions : undefined;
  const step = [c.step, divisions, tunable ? declaredStep(tunable) : undefined, meta?.step].find(positive) ?? (max - min) / 100;
  return { min, max, step };
}

// ------------------------------------------------------------------------------------------------ number slider

interface SliderCfg extends RangeCfg {
  binding: Binding;
  publishWhileDragging?: boolean;
}

export interface RangeSliderProps extends SliderRange {
  /** The robot's value (NaN while there is none). */
  value: number;
  /** Size of the box the slider fills (px): the head, the track, and the tick scale scale with it. */
  width: number;
  height: number;
  /** Accessible name. */
  label: string;
  disabled?: boolean;
  /** Why it cannot be changed right now ('' when it can); the tooltip. */
  locked?: string;
  /** Send while dragging (at most every 80 ms), not only on release. */
  publishWhileDragging?: boolean;
  /** Sends a value to the robot; resolves when the robot answered.  `drag` is BoundValue.set's. */
  set(v: number, drag: { told?: boolean }): Promise<unknown>;
}

/**
 * The value on top, a rounded track with a round thumb, and a labeled tick scale underneath (the parts that fit the
 * height).  It keeps the dragged value until the robot answered, with a spinner while a value travels.  Used by the
 * number slider widget and by the Robot inputs card's slider rows.
 */
export function RangeSlider({ value: robotValue, min, max, step, width, height, label, disabled, locked, publishWhileDragging, set }: RangeSliderProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const lastSent = useRef(0);
  const drag = useRef<{ told?: boolean; ended?: boolean }>({});
  const shown = draft ?? robotValue;
  const send = async (v: number) => {
    setBusy(true);
    await set(v, drag.current);
    setBusy(false);
  };
  const release = () => {
    drag.current.ended = true;
    if (draft != null) void send(draft).then(() => setDraft(null));
  };

  const thumb = height >= 84 ? 22 : 18;
  const ticks = height >= 46;
  const labels = height >= 56;
  const scaleH = labels ? SCALE_H : ticks ? SCALE_H_TICKS : 0;
  const text = Number.isFinite(shown) ? formatNumber(shown) : '–';
  // With very little height only the slider itself stays (the value is in its tooltip and its accessible text).
  const head = height >= 34;
  const valueFont = clamp(Math.min((height - thumb - scaleH - 4) / 1.2, (width * 0.5) / Math.max(1, text.length * 0.6)), 13, 30);
  const frac = clamp(((Number.isFinite(shown) ? shown : min) - min) / (max - min || 1), 0, 1);
  const rangeStyle = { '--bw-thumb': `${thumb}px`, '--bw-fill': `${thumb / 2 + frac * Math.max(0, width - 4 - thumb)}px` } as CSSProperties;
  return (
    <div className={`bw-slider ${draft != null ? 'dragging' : ''}`} title={locked || (head ? undefined : `${label}: ${text}`)}>
      {head && (
        <div className="bw-slider-head" style={{ height: Math.ceil(valueFont * 1.2) }}>
          {!labels && <span className="mono bw-slider-end">{tickLabel(min)}</span>}
          <span className="mono bw-slider-value" style={{ fontSize: valueFont }}>
            {text}
          </span>
          {!labels && <span className="mono bw-slider-end">{tickLabel(max)}</span>}
        </div>
      )}
      <input
        type="range"
        className="bw-range"
        style={rangeStyle}
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(shown) ? shown : min}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={text}
        onChange={(e) => {
          const v = Number(e.target.value);
          setDraft(v);
          if (drag.current.ended) drag.current = {};
          if (publishWhileDragging && performance.now() - lastSent.current > 80) {
            lastSent.current = performance.now();
            void set(v, drag.current);
          }
        }}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
      {ticks && <TickScale min={min} max={max} length={Math.max(10, width)} labels={labels} inset={thumb / 2 + 1.25} />}
      <Sending on={busy} />
    </div>
  );
}

/** A number slider: the bound input's range from the config, the tunable, or the topic, else "No range". */
function NumberSlider({ config, width, height }: WidgetProps<SliderCfg>) {
  const b = useBinding(config.binding);
  const openSettings = useOpenSettings();
  if (!bindingLabel(config.binding)) return <Unbound what="a robot input" />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const range = resolveSliderRange(config, b.tunable, b.topic?.meta);
  if (!range)
    return (
      <WidgetState
        kind="missing"
        title="No range for this setpoint"
        hint="Set a minimum and maximum here, or declare them in the robot code."
        action={openSettings ? { label: 'Open settings', onClick: openSettings, icon: 'gear' } : null}
      />
    );
  return (
    <RangeSlider
      {...range}
      value={typeof b.value === 'number' ? b.value : NaN}
      width={width}
      height={height}
      label={bindingLabel(config.binding)}
      disabled={!b.writable}
      locked={lockedReason(b)}
      publishWhileDragging={config.publishWhileDragging}
      set={(v, drag) => b.set(v, drag)}
    />
  );
}

function SliderSettings({ config, setConfig }: WidgetSettingsProps<SliderCfg>) {
  return (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <FieldGrid>
        <Field label="Minimum" hint="Empty = the range declared in the robot code.">
          <NumberInput value={config.min} onChange={(min) => setConfig({ min })} placeholder="From the robot" />
        </Field>
        <Field label="Maximum" hint="Empty = the range declared in the robot code.">
          <NumberInput value={config.max} onChange={(max) => setConfig({ max })} placeholder="From the robot" />
        </Field>
        <Field label="Step" hint="Empty = the robot's step, else 1/100 of the range.">
          <NumberInput value={config.step} onChange={(step) => setConfig({ step })} placeholder="Automatic" />
        </Field>
        <Field label="Divisions" hint="Snaps to this many equal steps.">
          <NumberInput value={config.divisions} onChange={(divisions) => setConfig({ divisions })} placeholder="None" />
        </Field>
      </FieldGrid>
      <Check checked={!!config.publishWhileDragging} onChange={(publishWhileDragging) => setConfig({ publishWhileDragging })}>
        Send while dragging (otherwise on release)
      </Check>
    </>
  );
}

export const numberSlider: WidgetDefinition<SliderCfg> = droppableInput<SliderCfg>({
  type: 'number-slider',
  name: 'Number slider',
  category: 'Inputs',
  description: 'Drag to set a robot number or a tunable constant. The scale underneath shows the range.',
  icon: 'sliders',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  // No meta range: min and max stay empty (the slider then asks for one), never a made-up 0 to 1.
  defaultConfig: (t) => ({
    binding: bindingFromTopic(t),
    min: t?.meta?.min as number | undefined,
    max: t?.meta?.max as number | undefined,
    step: t?.meta?.step as number | undefined,
  }),
  fit: (t) => (t.writable && t.type === 'double' ? (t.meta?.min != null && t.meta?.max != null ? 7 : 4) : 0),
  component: NumberSlider,
  settings: SliderSettings,
});

// ------------------------------------------------------------------------------------------------ number input

interface NumInCfg {
  binding: Binding;
  step?: number;
}

function NumberInputWidget({ config, width, height }: WidgetProps<NumInCfg>) {
  const b = useBinding(config.binding);
  const value = typeof b.value === 'number' ? b.value : NaN;
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const keys = useEnterEscHint(width);
  useEffect(() => {
    if (!editing) setText(Number.isFinite(value) ? String(value) : '');
  }, [value, editing]);
  if (!bindingLabel(config.binding)) return <Unbound what="a robot input" />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const step = config.step ?? 1;
  const commit = async (v: number) => {
    setBusy(true);
    await b.set(v);
    setBusy(false);
    setEditing(false);
  };
  /** Sends what is typed, or says why it cannot be sent (a whole-number tunable takes no 1.5). */
  const enter = () => {
    const p = scalarParser(b.tunable?.type ?? 'double')(text);
    if (p.ok) void commit(p.value as number);
    else notify(p.error || 'Type a number', 'warn');
  };
  // Clean float noise from repeated stepping (0.1 + 0.2).
  const stepped = (dir: 1 | -1) => parseFloat((value + dir * step).toPrecision(12));
  const hint = height >= 62;
  const ctl = clamp(height - (hint ? 22 : 0), 22, 52);
  const steppers = width >= 136;
  const canStep = b.writable && !busy && Number.isFinite(value);
  return (
    <div className="bw-numin" title={lockedReason(b) || undefined}>
      <div className="bw-numin-row" style={{ height: ctl }}>
        {steppers && (
          <button type="button" className="btn bw-step" style={{ width: ctl }} disabled={!canStep} onClick={() => commit(stepped(-1))} aria-label={`Decrease by ${step}`} title={`Decrease by ${step}`}>
            −
          </button>
        )}
        <input
          className={`input mono bw-numin-field ${editing ? 'editing' : ''}`}
          style={{ fontSize: clamp(ctl * 0.46, 14, 26) }}
          value={text}
          disabled={!b.writable}
          inputMode="decimal"
          aria-label={bindingLabel(config.binding)}
          onFocus={() => setEditing(true)}
          onBlur={() => {
            setEditing(false);
            setText(Number.isFinite(value) ? String(value) : '');
          }}
          onChange={(e) => {
            setEditing(true);
            setText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') enter();
            if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            if (e.key === 'ArrowUp' && Number.isFinite(value)) {
              e.preventDefault();
              void commit(stepped(1));
            }
            if (e.key === 'ArrowDown' && Number.isFinite(value)) {
              e.preventDefault();
              void commit(stepped(-1));
            }
          }}
        />
        {steppers && (
          <button type="button" className="btn bw-step" style={{ width: ctl }} disabled={!canStep} onClick={() => commit(stepped(1))} aria-label={`Increase by ${step}`} title={`Increase by ${step}`}>
            +
          </button>
        )}
      </div>
      {hint && <span className="hint bw-input-hint truncate">{editing ? keys.text : `Step ${formatNumber(step)}; type a value or use the arrow keys`}</span>}
      <Sending on={busy} />
    </div>
  );
}

export const numberInput: WidgetDefinition<NumInCfg> = droppableInput<NumInCfg>({
  type: 'number-input',
  name: 'Number input',
  category: 'Inputs',
  description: 'Type a number (Enter sends it) or step it with − / + and the arrow keys.',
  icon: 'hash',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t), step: (t?.meta?.step as number) ?? 1 }),
  fit: (t) => (t.writable && t.type === 'double' ? 6 : 0),
  component: NumberInputWidget,
  settings: ({ config, setConfig }) => (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <Field label="Step for − / +" hint="The arrow keys use the same step.">
        <NumberInput value={config.step} onChange={(step) => setConfig({ step })} placeholder="1" />
      </Field>
    </>
  ),
});

// ------------------------------------------------------------------------------------------------ toggles

interface ToggleCfg {
  binding: Binding;
  onText?: string;
  offText?: string;
}

/** Shown for a toggle without a value, for example a tunable whose object is not created yet: it is neither on nor off. */
const NO_VALUE_WHY = 'The robot has not sent a value yet.';

function ToggleSwitch({ config, width, height }: WidgetProps<ToggleCfg>) {
  const b = useBinding(config.binding);
  const [busy, setBusy] = useState(false);
  if (!bindingLabel(config.binding)) return <Unbound what="a robot toggle" />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const none = b.value == null;
  const on = b.value === true;
  const text = none ? 'No value' : on ? config.onText || 'On' : config.offText || 'Off';
  // The text wraps between words: its longest word needs room beside the 60 px switch, else both get smaller.
  const small = 68 + 15 * Math.max(...text.split(' ').map((w) => emWidth(w))) > width;
  return (
    <div className="bw-toggle" title={lockedReason(b) || (none ? NO_VALUE_WHY : undefined)}>
      <Switch
        big={height >= 30 && !small}
        checked={on}
        disabled={!b.writable || none || busy}
        onChange={async (v) => {
          setBusy(true);
          await b.set(v);
          setBusy(false);
        }}
        label={<span className={`bw-toggle-text ${on ? 'on' : ''}`} style={small ? { fontSize: 13 } : undefined}>{text}</span>}
      />
      <Sending on={busy} />
    </div>
  );
}

function ToggleButton({ config, width, height }: WidgetProps<ToggleCfg>) {
  const b = useBinding(config.binding);
  const [busy, setBusy] = useState(false);
  if (!bindingLabel(config.binding)) return <Unbound what="a robot toggle" />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const none = b.value == null;
  const on = b.value === true;
  const text = none ? 'No value' : on ? config.onText || 'On' : config.offText || 'Off';
  return (
    <button
      type="button"
      className={`btn bw-fill ${on ? 'go' : ''} ${busy ? 'busy' : ''}`}
      aria-pressed={none ? undefined : on}
      disabled={!b.writable || none}
      title={lockedReason(b) || (none && NO_VALUE_WHY) || `Click to turn ${shortName(bindingLabel(config.binding))} ${on ? 'off' : 'on'}`}
      style={{ fontSize: fitSize(width - 24, height - 10, emWidth(text) + 1.3, 13, 34, 1.3) }}
      onClick={async () => {
        setBusy(true);
        await b.set(!on);
        setBusy(false);
      }}
    >
      <span className={`bw-lamp ${on ? 'on' : ''}`} aria-hidden />
      <span className="bw-fill-text">{text}</span>
    </button>
  );
}

const toggleSettings = ({ config, setConfig }: WidgetSettingsProps<ToggleCfg>) => (
  <>
    <BindingPicker value={config.binding} valueTypes="boolean" onChange={(binding) => setConfig({ binding })} />
    <FieldGrid>
      <Field label="Text when on">
        <input className="input" value={config.onText ?? ''} placeholder="On" onChange={(e) => setConfig({ onText: e.target.value })} />
      </Field>
      <Field label="Text when off">
        <input className="input" value={config.offText ?? ''} placeholder="Off" onChange={(e) => setConfig({ offText: e.target.value })} />
      </Field>
    </FieldGrid>
  </>
);

export const toggleSwitch: WidgetDefinition<ToggleCfg> = droppableInput<ToggleCfg>({
  type: 'toggle-switch',
  name: 'Toggle switch',
  category: 'Inputs',
  description: 'An on/off switch for a robot toggle or a true/false tunable.',
  icon: 'toggle',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'boolean' && t.kind !== 'button' ? 7 : 0),
  component: ToggleSwitch,
  settings: toggleSettings,
});

export const toggleButton: WidgetDefinition<ToggleCfg> = droppableInput<ToggleCfg>({
  type: 'toggle-button',
  name: 'Toggle button',
  category: 'Inputs',
  description: 'A big button that flips a robot toggle or a true/false tunable (green with a lit lamp when on).',
  icon: 'button',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'boolean' && t.kind !== 'button' ? 5 : 0),
  component: ToggleButton,
  settings: toggleSettings,
});

// ------------------------------------------------------------------------------------------------ text input

function TextInputWidget({ config, width, height }: WidgetProps<{ binding: Binding }>) {
  const b = useBinding(config.binding);
  const value = typeof b.value === 'string' ? b.value : b.value == null ? '' : String(b.value);
  const [text, setText] = useState(value);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  // Hooks stay above the Unbound / Missing early returns.
  const [always] = useTextSendButton();
  const keys = useEnterEscHint(width);
  const inputRef = useRef<HTMLInputElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!dirty) setText(value);
  }, [value, dirty]);
  if (!bindingLabel(config.binding)) return <Unbound what="a robot text input" />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const commit = async () => {
    setBusy(true);
    const ok = await b.set(text);
    setBusy(false);
    if (!ok) return;
    // With the setting off, a clicked Send is about to unmount; hand focus back to the input so it is not lost.
    if (!always && sendRef.current && document.activeElement === sendRef.current) inputRef.current?.focus();
    setDirty(false);
  };
  const hint = height >= 62;
  const ctl = clamp(height - (hint ? 22 : 0), 22, 40);
  const compact = width < 176;
  // With the setting off, Send appears only while there is something to send; the input then fills the row.  The row
  // height (ctl) does not change, and the input stays mounted first in the row, so focus stays put when Send appears.
  const showSend = always || dirty || busy;
  return (
    <div className="bw-textin" title={lockedReason(b) || undefined}>
      <div className="bw-textin-row" style={{ height: ctl }}>
        <input
          ref={inputRef}
          className={`input ${dirty ? 'bw-dirty' : ''}`}
          value={text}
          disabled={!b.writable}
          aria-label={bindingLabel(config.binding)}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setDirty(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void commit();
            if (e.key === 'Escape') setDirty(false);
          }}
        />
        {showSend && (
          <button
            ref={sendRef}
            type="button"
            className={`btn primary bw-send ${compact ? 'icon' : ''} ${busy ? 'busy' : ''} ${always ? '' : 'bw-send-in'}`}
            disabled={!b.writable || !dirty}
            onClick={commit}
            aria-label="Send to the robot"
            title="Send to the robot (Enter)"
          >
            {compact ? '↵' : 'Send'}
          </button>
        )}
      </div>
      {hint && <span className="hint bw-input-hint truncate">{dirty ? (keys.stops ? keys.text : `Not sent yet: ${keys.text}`) : 'Type, then press Enter to send'}</span>}
    </div>
  );
}

export const textInput: WidgetDefinition<{ binding: Binding }> = droppableInput<{ binding: Binding }>({
  type: 'text-input',
  name: 'Text input',
  category: 'Inputs',
  description:
    'Type text for a robot text input or a string tunable, then press Enter or Send to apply it.',
  icon: 'pencil',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'string' && t.kind !== 'chooser' ? 6 : 0),
  component: TextInputWidget,
  settings: ({ config, setConfig }) => <BindingPicker value={config.binding} valueTypes="string" onChange={(binding) => setConfig({ binding })} />,
});

// ------------------------------------------------------------------------------------------------ choosers

interface ChooserCfg {
  topic: string;
  sort?: boolean;
}

/**
 * confirmed   the robot reports the option shown (its topic value equals the pick)
 * sending     the pick is on its way to the robot
 * unconfirmed the robot answered, but its topic still holds another option
 * empty       the robot has not published a value yet
 */
type ChooserState = 'confirmed' | 'sending' | 'unconfirmed' | 'empty';

function useChooser(topic: string) {
  const info = useRobot((s) => s.topics[topic]);
  const value = useThrottledTopic<string>(topic);
  const connected = useRobot((s) => s.status === 'connected');
  const options = useMemo(() => (Array.isArray(info?.meta?.options) ? (info!.meta!.options as string[]) : []), [info]);
  const [busy, setBusy] = useState<string | null>(null);
  // The option picked here that the robot has not confirmed yet (null = nothing pending: the robot's value shows).
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [topic]);
  useEffect(() => {
    if (picked != null && value === picked) setPicked(null);
  }, [value, picked]);
  const choose = async (opt: string) => {
    setPicked(opt);
    setBusy(opt);
    try {
      const r = await useRobot.getState().setTopic(topic, opt);
      if (!r.ok) {
        notify(r.error || 'The robot refused the choice', 'err');
        setPicked(null);
      }
    } catch (e) {
      notifyError('Could not send the choice', e);
      setPicked(null);
    } finally {
      setBusy(null);
    }
  };
  const pending = picked != null && picked !== value ? picked : null;
  const state: ChooserState = busy ? 'sending' : pending ? 'unconfirmed' : typeof value === 'string' && value !== '' ? 'confirmed' : 'empty';
  return { info, value, options, writable: connected && !!info?.writable, connected, busy, pending, state, choose };
}

function chooserStatus(state: ChooserState, value: string | undefined, pending: string | null): string {
  if (state === 'confirmed') return `Confirmed by the robot: ${value}`;
  if (state === 'sending') return `Sending ${pending ?? 'the choice'} to the robot`;
  if (state === 'unconfirmed') return `Not confirmed: the robot still reports ${value || 'no value'}`;
  return 'The robot has not reported a choice yet';
}

/** CSS class of a chooser state ('empty' would pick up the app's global .empty block, so it is 'none'). */
const stateClass = (s: ChooserState) => (s === 'empty' ? 'none' : s);

/** Round mark next to a chooser: green check = the robot confirmed the choice; amber ! = it did not (yet). */
function ConfirmMark({ state, title }: { state: ChooserState; title: string }) {
  return (
    <span className={`bw-confirm ${stateClass(state)}`} role="img" aria-label={title} title={title}>
      {state === 'sending' ? <span className="spinner" /> : state === 'confirmed' ? '✓' : state === 'unconfirmed' ? '!' : '–'}
    </span>
  );
}

function ComboChooser({ config, height }: WidgetProps<ChooserCfg>) {
  const c = useChooser(config.topic);
  const [query, setQuery] = useState('');
  if (!config.topic) return <Unbound what="a chooser topic" />;
  if (!c.connected || !c.info) return <Missing binding={{ kind: 'topic', name: config.topic }} />;
  const search = c.options.length > 8 && height >= 86;
  let options = config.sort ? [...c.options].sort() : c.options;
  if (search && query) options = options.filter((o) => o.toLowerCase().includes(query.toLowerCase()));
  const shown = c.pending ?? c.value ?? '';
  const status = chooserStatus(c.state, c.value, c.pending);
  const statusLine = height >= (search ? 110 : 62);
  const small = height < 40;
  return (
    <div className="bw-chooser" title={c.writable ? undefined : c.connected ? 'The robot does not accept changes to this chooser.' : 'Connect to the robot to change this choice.'}>
      {search && <input className="input small" placeholder="Search the options…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the options" />}
      <div className="bw-chooser-row">
        <select className={`select ${small ? 'small' : ''}`} style={height < 28 ? { height: Math.max(20, height) } : undefined} value={shown} disabled={!c.writable} aria-label={shortName(config.topic)} onChange={(e) => void c.choose(e.target.value)}>
          {shown === '' && (
            <option value="" disabled>
              Choose…
            </option>
          )}
          {shown !== '' && !options.includes(shown) && <option value={shown}>{shown}</option>}
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <ConfirmMark state={c.state} title={status} />
      </div>
      {statusLine && <span className={`bw-chooser-status ${stateClass(c.state)} truncate`}>{status}</span>}
    </div>
  );
}

function SplitChooser({ config, width, height }: WidgetProps<ChooserCfg>) {
  const c = useChooser(config.topic);
  if (!config.topic) return <Unbound what="a chooser topic" />;
  if (!c.connected || !c.info) return <Missing binding={{ kind: 'topic', name: config.topic }} />;
  const options = config.sort ? [...c.options].sort() : c.options;
  if (options.length === 0) return <WidgetState kind="empty" title="No options" hint="The robot published this chooser without options." icon="list" />;
  // Pills share the rows evenly: estimate how many rows the options need at this width.
  const need = options.reduce((sum, o) => sum + Math.max(56, emWidth(o) * 13 + 44), 0) + (options.length - 1) * 6;
  const rows = clamp(Math.ceil(need / Math.max(1, width)), 1, options.length);
  const pillH = clamp((height - (rows - 1) * 6) / rows, 26, 44);
  return (
    <div className="bw-split" role="group" aria-label={shortName(config.topic)}>
      {options.map((o) => {
        const selected = c.value === o;
        return (
          <button
            key={o}
            type="button"
            aria-pressed={selected}
            className={`btn bw-pill ${selected ? 'primary' : ''} ${c.busy === o ? 'busy' : ''} ${c.pending === o && c.busy !== o ? 'unconfirmed' : ''}`}
            style={{ height: pillH }}
            disabled={!c.writable}
            onClick={() => void c.choose(o)}
            title={selected ? `${o} (confirmed by the robot)` : c.pending === o ? `${o} (not confirmed by the robot)` : o}
          >
            {selected && <span aria-hidden>✓</span>}
            {c.pending === o && c.busy !== o && <span aria-hidden>!</span>}
            <OptionMark option={o} options={options} />
            <span className="truncate">{o}</span>
          </button>
        );
      })}
    </div>
  );
}

const chooserSettings = ({ config, setConfig }: WidgetSettingsProps<ChooserCfg>) => (
  <>
    <Field label="Chooser topic" hint="Made by Kinetic.chooser(name, options, default) in the robot code.">
      <TopicPicker value={config.topic} kinds={['chooser']} onChange={(topic) => setConfig({ topic })} />
    </Field>
    <Check checked={!!config.sort} onChange={(sort) => setConfig({ sort })}>
      Sort the options A to Z
    </Check>
  </>
);

export const chooser: WidgetDefinition<ChooserCfg> = droppable<ChooserCfg>({
  type: 'chooser',
  name: 'Chooser (dropdown)',
  category: 'Inputs',
  description: 'Pick one option of a robot chooser, such as the autonomous route or the alliance. A green ✓ shows that the robot confirmed the choice.',
  icon: 'dropdown',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'chooser' ? 8 : 0),
  component: ComboChooser,
  settings: chooserSettings,
});

export const splitChooser: WidgetDefinition<ChooserCfg> = droppable<ChooserCfg>({
  type: 'split-chooser',
  name: 'Chooser (buttons)',
  category: 'Inputs',
  description: 'All options of a robot chooser as pill buttons; the one the robot confirmed is purple with a ✓.',
  icon: 'dropdown',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'chooser' ? (Array.isArray(t.meta?.options) && (t.meta!.options as string[]).length <= 4 ? 9 : 5) : 0),
  component: SplitChooser,
  settings: chooserSettings,
});

// ------------------------------------------------------------------------------------------------ buttons

export interface RobotButtonProps {
  /** The button topic (kind 'button'); a press sends true. */
  topic: string;
  text: string;
  disabled?: boolean;
  /** Why it cannot be pressed ('' when it can); the tooltip instead of "Press <topic>". */
  reason?: string;
  /** Default 'btn primary bw-fill' (fills its box). */
  className?: string;
  style?: CSSProperties;
  /** The tooltip while it can be pressed (default "Press <topic>"). */
  title?: string;
  /** Its text may be cut to two lines on purpose (the full text is in the tooltip). */
  allowTruncate?: boolean;
}

/**
 * One press of a robot button: sends true to the topic, with a spinner while it travels, a ✓ in the corner when the
 * robot took it, and an error toast when it refused.  Used by the Button widget and the Robot inputs card.
 */
export function RobotButton({ topic, text, disabled, reason, className = 'btn primary bw-fill', style, title, allowTruncate }: RobotButtonProps) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={`${className} ${busy ? 'busy' : ''}`}
      disabled={disabled}
      style={style}
      title={reason || title || `Press ${topic}`}
      data-audit-allow-truncate={allowTruncate || undefined}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await useRobot.getState().setTopic(topic, true);
          if (!r.ok) notify(r.error || 'The robot refused the press', 'err');
          else {
            setDone(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setDone(false), 900);
          }
        } catch (e) {
          notifyError('Could not press the button', e);
        } finally {
          setBusy(false);
        }
      }}
    >
      <span className="bw-fill-text">{text}</span>
      {done && (
        <span className="bw-fill-done" aria-hidden>
          ✓
        </span>
      )}
    </button>
  );
}

function PressButton({ config, width, height }: WidgetProps<{ topic: string; text?: string }>) {
  const info = useRobot((s) => s.topics[config.topic]);
  const connected = useRobot((s) => s.status === 'connected');
  if (!config.topic) return <Unbound what="a button topic" />;
  if (!connected || !info) return <Missing binding={{ kind: 'topic', name: config.topic }} />;
  const text = config.text || shortName(config.topic) || 'Press';
  return (
    <RobotButton
      topic={config.topic}
      text={text}
      disabled={!info.writable}
      reason={!info.writable ? 'The robot does not accept presses on this topic.' : ''}
      style={{ fontSize: fitSize(width - 24, height - 10, emWidth(text), 13, 34, 1.3) }}
    />
  );
}

export const button: WidgetDefinition<{ topic: string; text?: string }> = droppable<{ topic: string; text?: string }>({
  type: 'button',
  name: 'Button',
  category: 'Inputs',
  description: 'Presses a robot button (Kinetic.button in the robot code returns true once).',
  icon: 'button',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'button' ? 9 : 0),
  component: PressButton,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Button topic" hint="Made by Kinetic.button(name) in the robot code.">
        <TopicPicker value={config.topic} kinds={['button']} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <Field label="Button text" hint="Empty = the topic name.">
        <input className="input" value={config.text ?? ''} onChange={(e) => setConfig({ text: e.target.value })} />
      </Field>
    </>
  ),
});

interface ActionCfg {
  binding: Binding;
  value: string;
  text?: string;
}

function parsePreset(s: string): unknown {
  const t = s.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t !== '' && Number.isFinite(Number(t))) return Number(t);
  try {
    if (t.startsWith('[') || t.startsWith('{')) return JSON.parse(t);
  } catch {
    /* plain text */
  }
  return s;
}

function ActionButton({ config, width, height }: WidgetProps<ActionCfg>) {
  const b = useBinding(config.binding);
  const [busy, setBusy] = useState(false);
  if (!bindingLabel(config.binding)) return <Unbound what="what it sets" droppable={false} />;
  if (!b.connected || !b.exists) return <Missing binding={config.binding} />;
  const preset = parsePreset(config.value ?? '');
  const text = config.text || `Set ${bindingLabel(config.binding)} = ${formatValue(preset)}`;
  const active = JSON.stringify(b.value) === JSON.stringify(preset);
  return (
    <button
      type="button"
      className={`btn bw-fill ${active ? 'primary' : ''} ${busy ? 'busy' : ''}`}
      aria-pressed={active}
      disabled={!b.writable}
      style={{ fontSize: fitSize(width - 24, height - 10, emWidth(text) + (active ? 1.2 : 0), 12, 28, 1.3) }}
      title={lockedReason(b) || `Sets ${bindingLabel(config.binding)} to ${formatValue(preset)}${active ? ' (the current value)' : ''}`}
      onClick={async () => {
        setBusy(true);
        await b.set(preset);
        setBusy(false);
      }}
    >
      {active && <span aria-hidden>✓</span>}
      <span className="bw-fill-text">{text}</span>
    </button>
  );
}

export const actionButton: WidgetDefinition<ActionCfg> = {
  type: 'action-button',
  name: 'Preset button',
  category: 'Inputs',
  description: 'One click sets a robot input or a tunable to a preset value (for example a target speed of 1200). Purple with a ✓ while that value is set.',
  icon: 'button',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t), value: '' }),
  component: ActionButton,
  settings: ({ config, setConfig }) => (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <Field label="Value to set" hint="A number, true or false, text, or a JSON array.">
        <input className="input mono" value={config.value ?? ''} onChange={(e) => setConfig({ value: e.target.value })} spellCheck={false} />
      </Field>
      <Field label="Button text" hint="Empty = automatic.">
        <input className="input" value={config.text ?? ''} onChange={(e) => setConfig({ text: e.target.value })} />
      </Field>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ tunable

function TunableWidget({ config, height }: WidgetProps<{ id: string }>) {
  const field = useRobot((s) => s.tunableById[config.id]);
  const connected = useRobot((s) => s.status === 'connected');
  if (!config.id) return <Unbound what="a tunable" droppable={false} />;
  if (!connected || !field) return <Missing binding={{ kind: 'tunable', id: config.id }} />;
  return (
    <div className="bw-tunable">
      <div className="bw-tunable-head">
        <span className="mono bw-tunable-name truncate" title={field.id}>
          {field.name}
        </span>
        <span className="chip">{field.type}</span>
        {field.modified && (
          <span className="badge info" title="The value differs from the one compiled into the robot code">
            Changed
          </span>
        )}
        {field.saved && (
          <span className="badge ok" title="Saved on the robot: applied at every robot start">
            ✓ Saved
          </span>
        )}
      </div>
      <TunableEditor field={field} compact />
      {height >= 124 && (
        <span className="hint truncate" title={`Default ${formatValue(field.defaultValue)}`}>
          Default {formatValue(field.defaultValue)}
        </span>
      )}
    </div>
  );
}

export const tunable: WidgetDefinition<{ id: string }> = {
  type: 'tunable',
  name: 'Tunable',
  category: 'Tuning',
  description: 'Edit one tunable constant of any type right on a tab (numbers, switches, lists, tables).',
  icon: 'sliders',
  bodyPadding: 0,
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({ id: '' }),
  component: TunableWidget,
  settings: ({ config, setConfig }) => (
    <Field label="Tunable" hint="Any constant from the Tunables page.">
      <TunablePicker value={config.id} onChange={(id) => setConfig({ id })} />
    </Field>
  ),
};

export const inputWidgets = [numberSlider, numberInput, toggleSwitch, toggleButton, textInput, chooser, splitChooser, button, actionButton, tunable];
