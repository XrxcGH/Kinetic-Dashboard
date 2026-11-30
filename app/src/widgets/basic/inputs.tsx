// Input widgets: number slider, number input, toggle switch, toggle button, text input, chooser (combo box),
// split-button chooser, button, action button, and the tunable editor.  Inputs drive a writable robot topic
// (Kinetic.number / toggle / text / chooser / button) or a tunable constant.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { formatNumber, formatValue } from '../../components/format';
import { Switch } from '../../components/Switch';
import { TunableEditor } from '../../components/TunableEditor';
import { notify, notifyError } from '../../components/toast';
import { BindingPicker, Field, NoData, NumberInput, TopicPicker, TunablePicker, bindingLabel, fitFont, useBinding, type Binding } from './common';

function bindingFromTopic(t?: TopicInfo): Binding {
  return { kind: 'topic', name: t?.name ?? '' };
}

// ------------------------------------------------------------------------------------------------ number slider

interface SliderCfg {
  binding: Binding;
  min: number;
  max: number;
  step?: number;
  divisions?: number;
  publishWhileDragging?: boolean;
}

function NumberSlider({ config }: WidgetProps<SliderCfg>) {
  const b = useBinding(config.binding);
  const robotValue = typeof b.value === 'number' ? b.value : NaN;
  const [draft, setDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const lastSent = useRef(0);
  const min = config.min ?? 0;
  const max = config.max ?? 1;
  const step = config.step ?? (config.divisions ? (max - min) / config.divisions : (max - min) / 100);
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it controls in the settings" />;
  if (!b.exists) return <NoData />;
  const shown = draft ?? robotValue;
  const send = async (v: number) => {
    setBusy(true);
    await b.set(v);
    setBusy(false);
  };
  return (
    <div className="bw-slider">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="mono muted">{formatNumber(min)}</span>
        <b className={`mono bw-slider-value ${busy ? 'pulse' : ''}`}>{Number.isFinite(shown) ? formatNumber(shown) : '–'}</b>
        <span className="mono muted">{formatNumber(max)}</span>
      </div>
      <input
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(shown) ? shown : min}
        disabled={!b.writable}
        aria-label={bindingLabel(config.binding)}
        onChange={(e) => {
          const v = Number(e.target.value);
          setDraft(v);
          if (config.publishWhileDragging && performance.now() - lastSent.current > 80) {
            lastSent.current = performance.now();
            void b.set(v);
          }
        }}
        onPointerUp={() => {
          if (draft != null) void send(draft).then(() => setDraft(null));
        }}
        onKeyUp={() => {
          if (draft != null) void send(draft).then(() => setDraft(null));
        }}
      />
    </div>
  );
}

function SliderSettings({ config, setConfig }: WidgetSettingsProps<SliderCfg>) {
  return (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <div className="form-grid">
        <Field label="Minimum">
          <NumberInput value={config.min} onChange={(min) => setConfig({ min: min ?? 0 })} />
        </Field>
        <Field label="Maximum">
          <NumberInput value={config.max} onChange={(max) => setConfig({ max: max ?? 1 })} />
        </Field>
        <Field label="Step (empty = 1/100 of the range)">
          <NumberInput value={config.step} onChange={(step) => setConfig({ step })} />
        </Field>
        <Field label="Divisions (snaps to N equal steps)">
          <NumberInput value={config.divisions} onChange={(divisions) => setConfig({ divisions })} />
        </Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={!!config.publishWhileDragging} onChange={(e) => setConfig({ publishWhileDragging: e.target.checked })} /> Send while dragging (otherwise
        on release)
      </label>
    </>
  );
}

export const numberSlider: WidgetDefinition<SliderCfg> = {
  type: 'number-slider',
  name: 'Number slider',
  category: 'Inputs',
  description: 'Drag to set a robot number or a tunable constant.',
  defaultSize: { w: 4, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({
    binding: bindingFromTopic(t),
    min: (t?.meta?.min as number) ?? 0,
    max: (t?.meta?.max as number) ?? 1,
    step: t?.meta?.step as number | undefined,
  }),
  fit: (t) => (t.writable && t.type === 'double' ? (t.meta?.min != null && t.meta?.max != null ? 7 : 4) : 0),
  component: NumberSlider,
  settings: SliderSettings,
};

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
  useEffect(() => {
    if (!editing) setText(Number.isFinite(value) ? String(value) : '');
  }, [value, editing]);
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it controls in the settings" />;
  if (!b.exists) return <NoData />;
  const step = config.step ?? 1;
  const commit = async (v: number) => {
    if (!Number.isFinite(v)) {
      notify('Type a number', 'warn');
      return;
    }
    setBusy(true);
    await b.set(v);
    setBusy(false);
    setEditing(false);
  };
  return (
    <div className="bw-numin row">
      <button className="btn small" disabled={!b.writable || busy} onClick={() => commit(value - step)} aria-label={`Decrease by ${step}`}>
        −
      </button>
      <input
        className={`input mono bw-numin-field ${editing ? 'editing' : ''}`}
        style={{ fontSize: Math.min(28, Math.max(14, height * 0.35)), minWidth: 0, width: Math.max(60, width - 110) }}
        value={text}
        disabled={!b.writable}
        inputMode="decimal"
        aria-label={bindingLabel(config.binding)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          setText(Number.isFinite(value) ? String(value) : '');
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit(Number(text));
          if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
          if (e.key === 'ArrowUp') void commit(value + step);
          if (e.key === 'ArrowDown') void commit(value - step);
        }}
      />
      <button className="btn small" disabled={!b.writable || busy} onClick={() => commit(value + step)} aria-label={`Increase by ${step}`}>
        +
      </button>
      {busy && <span className="spinner" aria-label="Sending" />}
    </div>
  );
}

export const numberInput: WidgetDefinition<NumInCfg> = {
  type: 'number-input',
  name: 'Number input',
  category: 'Inputs',
  description: 'Type a number (Enter sends it) or step it with − / + and the arrow keys.',
  defaultSize: { w: 3, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t), step: (t?.meta?.step as number) ?? 1 }),
  fit: (t) => (t.writable && t.type === 'double' ? 6 : 0),
  component: NumberInputWidget,
  settings: ({ config, setConfig }) => (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <Field label="Step for − / +">
        <NumberInput value={config.step} onChange={(step) => setConfig({ step })} />
      </Field>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ toggles

interface ToggleCfg {
  binding: Binding;
  onText?: string;
  offText?: string;
}

function ToggleSwitch({ config }: WidgetProps<ToggleCfg>) {
  const b = useBinding(config.binding);
  const [busy, setBusy] = useState(false);
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it controls in the settings" />;
  if (!b.exists) return <NoData />;
  const on = b.value === true;
  return (
    <div className={`bw-toggle ${busy ? 'pulse' : ''}`}>
      <Switch
        big
        checked={on}
        disabled={!b.writable || busy}
        onChange={async (v) => {
          setBusy(true);
          await b.set(v);
          setBusy(false);
        }}
        label={<b>{on ? config.onText || 'ON' : config.offText || 'OFF'}</b>}
      />
    </div>
  );
}

function ToggleButton({ config, width, height }: WidgetProps<ToggleCfg>) {
  const b = useBinding(config.binding);
  const [busy, setBusy] = useState(false);
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it controls in the settings" />;
  if (!b.exists) return <NoData />;
  const on = b.value === true;
  const text = on ? config.onText || 'ON' : config.offText || 'OFF';
  return (
    <button
      className={`btn bw-fill ${on ? 'go' : ''} ${busy ? 'busy' : ''}`}
      aria-pressed={on}
      disabled={!b.writable}
      style={{ fontSize: fitFont(width, height, text.length + 3, 13, 32) }}
      onClick={async () => {
        setBusy(true);
        await b.set(!on);
        setBusy(false);
      }}
    >
      {on ? '● ' : '○ '}
      {text}
    </button>
  );
}

const toggleSettings = ({ config, setConfig }: WidgetSettingsProps<ToggleCfg>) => (
  <>
    <BindingPicker value={config.binding} valueTypes="boolean" onChange={(binding) => setConfig({ binding })} />
    <div className="form-grid">
      <Field label="Text when on">
        <input className="input" value={config.onText ?? ''} placeholder="ON" onChange={(e) => setConfig({ onText: e.target.value })} />
      </Field>
      <Field label="Text when off">
        <input className="input" value={config.offText ?? ''} placeholder="OFF" onChange={(e) => setConfig({ offText: e.target.value })} />
      </Field>
    </div>
  </>
);

export const toggleSwitch: WidgetDefinition<ToggleCfg> = {
  type: 'toggle-switch',
  name: 'Toggle switch',
  category: 'Inputs',
  description: 'An on/off switch for a robot toggle or a true/false tunable.',
  defaultSize: { w: 2, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'boolean' && t.kind !== 'button' ? 7 : 0),
  component: ToggleSwitch,
  settings: toggleSettings,
};

export const toggleButton: WidgetDefinition<ToggleCfg> = {
  type: 'toggle-button',
  name: 'Toggle button',
  category: 'Inputs',
  description: 'A big button that flips a robot toggle or a true/false tunable (green when on).',
  defaultSize: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'boolean' && t.kind !== 'button' ? 5 : 0),
  component: ToggleButton,
  settings: toggleSettings,
};

// ------------------------------------------------------------------------------------------------ text input

function TextInputWidget({ config }: WidgetProps<{ binding: Binding }>) {
  const b = useBinding(config.binding);
  const value = typeof b.value === 'string' ? b.value : b.value == null ? '' : String(b.value);
  const [text, setText] = useState(value);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setText(value);
  }, [value, dirty]);
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it controls in the settings" />;
  if (!b.exists) return <NoData />;
  const commit = async () => {
    if (await b.set(text)) setDirty(false);
  };
  return (
    <div className="row bw-textin">
      <input
        className="input"
        value={text}
        disabled={!b.writable}
        aria-label={bindingLabel(config.binding)}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit();
          if (e.key === 'Escape') setDirty(false);
        }}
        style={{ flex: 1, minWidth: 0 }}
      />
      <button className="btn small primary" disabled={!b.writable || !dirty} onClick={commit}>
        Send
      </button>
    </div>
  );
}

export const textInput: WidgetDefinition<{ binding: Binding }> = {
  type: 'text-input',
  name: 'Text input',
  category: 'Inputs',
  description: 'Type text for a robot text input or a string tunable; Enter or Send applies it.',
  defaultSize: { w: 4, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t) }),
  fit: (t) => (t.writable && t.type === 'string' && t.kind !== 'chooser' ? 6 : 0),
  component: TextInputWidget,
  settings: ({ config, setConfig }) => <BindingPicker value={config.binding} valueTypes="string" onChange={(binding) => setConfig({ binding })} />,
};

// ------------------------------------------------------------------------------------------------ choosers

interface ChooserCfg {
  topic: string;
  sort?: boolean;
}

function useChooser(topic: string) {
  const info = useRobot((s) => s.topics[topic]);
  const value = useThrottledTopic<string>(topic);
  const connected = useRobot((s) => s.status === 'connected');
  const options = useMemo(() => (Array.isArray(info?.meta?.options) ? (info!.meta!.options as string[]) : []), [info]);
  const [busy, setBusy] = useState<string | null>(null);
  const choose = async (opt: string) => {
    setBusy(opt);
    try {
      const r = await useRobot.getState().setTopic(topic, opt);
      if (!r.ok) notify(r.error || 'The robot refused the choice', 'err');
    } catch (e) {
      notifyError('Could not send the choice', e);
    } finally {
      setBusy(null);
    }
  };
  return { info, value, options, writable: connected && !!info?.writable, busy, choose };
}

function ComboChooser({ config }: WidgetProps<ChooserCfg>) {
  const c = useChooser(config.topic);
  const [query, setQuery] = useState('');
  if (!config.topic) return <NoData text="Choose a chooser topic in the settings" />;
  if (!c.info) return <NoData />;
  let options = config.sort ? [...c.options].sort() : c.options;
  if (query) options = options.filter((o) => o.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="bw-chooser col">
      {c.options.length > 8 && (
        <input className="input" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the options" />
      )}
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select
          className="select"
          style={{ flex: 1, minWidth: 0 }}
          value={c.value ?? ''}
          disabled={!c.writable}
          aria-label={config.topic}
          onChange={(e) => void c.choose(e.target.value)}
        >
          {c.value && !options.includes(c.value) && <option value={c.value}>{c.value}</option>}
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        {c.busy && <span className="spinner" aria-label="Sending" />}
      </div>
    </div>
  );
}

function SplitChooser({ config }: WidgetProps<ChooserCfg>) {
  const c = useChooser(config.topic);
  if (!config.topic) return <NoData text="Choose a chooser topic in the settings" />;
  if (!c.info) return <NoData />;
  const options = config.sort ? [...c.options].sort() : c.options;
  return (
    <div className="bw-split" role="radiogroup" aria-label={config.topic}>
      {options.map((o) => (
        <button
          key={o}
          role="radio"
          aria-checked={c.value === o}
          className={`btn small ${c.value === o ? 'primary' : ''} ${c.busy === o ? 'busy' : ''}`}
          disabled={!c.writable}
          onClick={() => void c.choose(o)}
          title={o}
        >
          <span className="truncate">{o}</span>
        </button>
      ))}
    </div>
  );
}

const chooserSettings = ({ config, setConfig }: WidgetSettingsProps<ChooserCfg>) => (
  <>
    <Field label="Chooser topic" hint="Made by Kinetic.chooser(name, options, default) in the robot code.">
      <TopicPicker value={config.topic} kinds={['chooser']} onChange={(topic) => setConfig({ topic })} />
    </Field>
    <label className="checkbox">
      <input type="checkbox" checked={!!config.sort} onChange={(e) => setConfig({ sort: e.target.checked })} /> Sort the options A to Z
    </label>
  </>
);

export const chooser: WidgetDefinition<ChooserCfg> = {
  type: 'chooser',
  name: 'Chooser (dropdown)',
  category: 'Inputs',
  description: 'Pick one option of a robot chooser, such as the autonomous route or the alliance. Searchable when long.',
  defaultSize: { w: 4, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'chooser' ? 8 : 0),
  component: ComboChooser,
  settings: chooserSettings,
};

export const splitChooser: WidgetDefinition<ChooserCfg> = {
  type: 'split-chooser',
  name: 'Chooser (buttons)',
  category: 'Inputs',
  description: 'All options of a robot chooser as buttons; the chosen one is purple.',
  defaultSize: { w: 4, h: 1 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'chooser' ? (Array.isArray(t.meta?.options) && (t.meta!.options as string[]).length <= 4 ? 9 : 5) : 0),
  component: SplitChooser,
  settings: chooserSettings,
};

// ------------------------------------------------------------------------------------------------ buttons

function PressButton({ config, width, height }: WidgetProps<{ topic: string; text?: string }>) {
  const info = useRobot((s) => s.topics[config.topic]);
  const connected = useRobot((s) => s.status === 'connected');
  const [busy, setBusy] = useState(false);
  if (!config.topic) return <NoData text="Choose a button topic in the settings" />;
  const text = config.text || config.topic.split('/').pop() || 'Press';
  return (
    <button
      className={`btn primary bw-fill ${busy ? 'busy' : ''}`}
      disabled={!connected || !info?.writable}
      style={{ fontSize: fitFont(width, height, text.length + 1, 13, 30) }}
      title={info ? config.topic : `${config.topic} (not published by the robot right now)`}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await useRobot.getState().setTopic(config.topic, true);
          if (!r.ok) notify(r.error || 'The robot refused the press', 'err');
        } catch (e) {
          notifyError('Could not press the button', e);
        } finally {
          setBusy(false);
        }
      }}
    >
      {text}
    </button>
  );
}

export const button: WidgetDefinition<{ topic: string; text?: string }> = {
  type: 'button',
  name: 'Button',
  category: 'Inputs',
  description: 'Presses a robot button (Kinetic.button in the robot code returns true once).',
  defaultSize: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.kind === 'button' ? 9 : 0),
  component: PressButton,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Button topic">
        <TopicPicker value={config.topic} kinds={['button']} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <Field label="Button text">
        <input className="input" value={config.text ?? ''} onChange={(e) => setConfig({ text: e.target.value })} />
      </Field>
    </>
  ),
};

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
  if (!bindingLabel(config.binding)) return <NoData text="Choose what it sets in the settings" />;
  const preset = parsePreset(config.value ?? '');
  const text = config.text || `Set ${bindingLabel(config.binding)} = ${formatValue(preset)}`;
  const active = JSON.stringify(b.value) === JSON.stringify(preset);
  return (
    <button
      className={`btn bw-fill ${active ? 'primary' : ''} ${busy ? 'busy' : ''}`}
      disabled={!b.writable}
      style={{ fontSize: fitFont(width, height, text.length + 1, 12, 26) }}
      title={`Sets ${bindingLabel(config.binding)} to ${formatValue(preset)}`}
      onClick={async () => {
        setBusy(true);
        await b.set(preset);
        setBusy(false);
      }}
    >
      {active ? '✓ ' : ''}
      {text}
    </button>
  );
}

export const actionButton: WidgetDefinition<ActionCfg> = {
  type: 'action-button',
  name: 'Preset button',
  category: 'Inputs',
  description: 'One click sets a robot input or a tunable to a preset value (for example a target speed of 1200).',
  defaultSize: { w: 3, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ binding: bindingFromTopic(t), value: '' }),
  component: ActionButton,
  settings: ({ config, setConfig }) => (
    <>
      <BindingPicker value={config.binding} valueTypes="number" onChange={(binding) => setConfig({ binding })} />
      <Field label="Value to set" hint="A number, true or false, text, or a JSON array.">
        <input className="input mono" value={config.value ?? ''} onChange={(e) => setConfig({ value: e.target.value })} />
      </Field>
      <Field label="Button text (empty = automatic)">
        <input className="input" value={config.text ?? ''} onChange={(e) => setConfig({ text: e.target.value })} />
      </Field>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ tunable

function TunableWidget({ config }: WidgetProps<{ id: string }>) {
  const field = useRobot((s) => s.tunableById[config.id]);
  if (!config.id) return <NoData text="Choose a tunable in the settings" />;
  if (!field) return <NoData text="Tunable not found on the robot" />;
  return (
    <div className="bw-tunable col">
      <div className="row" style={{ gap: 6 }}>
        <span className="hint truncate" title={field.id}>
          default {formatValue(field.defaultValue)}
        </span>
        {field.modified && <span className="badge info">changed</span>}
        {field.saved && <span className="badge ok">✓ saved</span>}
      </div>
      <TunableEditor field={field} compact />
    </div>
  );
}

export const tunable: WidgetDefinition<{ id: string }> = {
  type: 'tunable',
  name: 'Tunable',
  category: 'Tuning',
  description: 'Edit one tunable constant of any type right on a tab (numbers, switches, lists, tables).',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 1 },
  defaultConfig: () => ({ id: '' }),
  component: TunableWidget,
  settings: ({ config, setConfig }) => (
    <Field label="Tunable">
      <TunablePicker value={config.id} onChange={(id) => setConfig({ id })} />
    </Field>
  ),
};

export const inputWidgets = [numberSlider, numberInput, toggleSwitch, toggleButton, textInput, chooser, splitChooser, button, actionButton, tunable];
