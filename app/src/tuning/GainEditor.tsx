// Inline editor for one controller gain: a rounded stepper (minus, value, plus) and quick percent chips; every change
// is sent live.  A gain is a numeric tunable (its id, "<Group>.<FIELD>", sent with store.tune) or a writable gain topic
// the robot code publishes (Kinetic.pidf: role 'gain'; the id "topic:<name>", sent with store.setTopic).
import { useState } from 'react';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { NumberInput } from '../components/pickers';
import { clamp, niceStep, roundSig } from '../lib/num';
import { errorText } from '../lib/text';
import '../components/panelKit.css';

/** The id prefix of a gain that is a topic (not a tunable). */
const TOPIC_GAIN_PREFIX = 'topic:';

/** The topic name of a "topic:<name>" gain id, else undefined (a tunable id). */
export function topicGainName(id: string): string | undefined {
  return id.startsWith(TOPIC_GAIN_PREFIX) ? id.slice(TOPIC_GAIN_PREFIX.length) : undefined;
}

/** True for a tunable gain id (one the robot can save and the code writer can write). */
export function isTunableGain(id: string): boolean {
  return topicGainName(id) === undefined;
}

/** A gain's short name: the field name of a tunable ("FLYWHEEL_P"), the last name part of a topic ("kP"). */
export function gainLabel(id: string): string {
  const topic = topicGainName(id);
  return topic !== undefined ? (topic.split('/').pop() ?? topic) : (id.split('.').pop() ?? id);
}

/** The current number of a gain (tunable or topic), or undefined. */
export function gainValue(id: string): number | undefined {
  const s = useRobot.getState();
  const topic = topicGainName(id);
  const v = topic !== undefined ? s.values[topic] : s.tunableById[id]?.value;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** Sends a gain live: a tunable with tune, a "topic:" gain with setTopic.  Shows a toast and returns false on failure. */
export async function tuneValue(id: string, value: number): Promise<boolean> {
  try {
    const topic = topicGainName(id);
    const r = topic !== undefined ? await useRobot.getState().setTopic(topic, value) : await useRobot.getState().tune(id, value);
    if (!r.ok) throw new Error(r.error || 'refused');
    return true;
  } catch (e) {
    notify(`Could not set ${gainLabel(id)}: ${errorText(e)}`, 'err');
    return false;
  }
}

/** What the editor shows, for a tunable or a topic. */
interface GainView {
  name: string;
  title: string;
  value: number;
  isInt: boolean;
  readOnly: boolean;
  readOnlyReason?: string;
  modified: boolean;
  /** A topic the code publishes: live only, not saved on the robot or written to code. */
  live: boolean;
  min?: number;
  max?: number;
  step?: number;
}

function finiteOrUndefined(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** The gain's view, or undefined when the robot has no such tunable or topic.  A hook: call it on every render. */
function useGainView(id: string): GainView | undefined {
  const topicName = topicGainName(id);
  const field = useRobot((s) => (topicName === undefined ? s.tunableById[id] : undefined));
  const topic = useRobot((s) => (topicName !== undefined ? s.topics[topicName] : undefined));
  const topicValue = useRobot((s) => (topicName !== undefined ? s.values[topicName] : undefined));
  if (topicName !== undefined) {
    if (!topic && topicValue === undefined) return undefined;
    const meta = topic?.meta;
    const label = typeof meta?.label === 'string' && meta.label.trim() ? meta.label : gainLabel(id);
    const value = typeof topicValue === 'number' ? topicValue : Number(topicValue ?? NaN);
    const step = finiteOrUndefined(meta?.step);
    return {
      name: label,
      title: topicName,
      value: Number.isFinite(value) ? value : 0,
      isInt: false,
      readOnly: !topic?.writable,
      readOnlyReason: topic?.writable ? undefined : 'The robot code publishes it as a reading, not an input.',
      modified: false,
      live: true,
      min: finiteOrUndefined(meta?.min),
      max: finiteOrUndefined(meta?.max),
      step: step && step > 0 ? step : undefined,
    };
  }
  if (!field) return undefined;
  const value = typeof field.value === 'number' ? field.value : Number(field.value);
  return {
    name: field.name,
    title: `${field.id}${field.readOnly ? ` (read-only: ${field.readOnlyReason ?? ''})` : ''}`,
    value,
    isInt: field.type === 'int' || field.type === 'long',
    readOnly: !!field.readOnly,
    readOnlyReason: field.readOnlyReason,
    modified: field.modified,
    live: false,
  };
}

export function GainEditor({ id, quick, onSent }: { id: string; quick: 'pid' | 'step'; onSent?(id: string, value: number): void }) {
  const g = useGainView(id);
  const [busy, setBusy] = useState(false);
  if (!g) {
    return (
      <div className="sp-gain">
        <span className="sp-gain-name muted" title={topicGainName(id) ?? id}>
          {gainLabel(id)}
        </span>
        <span className="hint">Not on the robot</span>
      </div>
    );
  }
  const { value, isInt, readOnly: ro } = g;
  const send = async (v: number) => {
    let nv = isInt ? Math.round(v) : roundSig(v, 8);
    if (g.min !== undefined || g.max !== undefined) nv = clamp(nv, g.min ?? -Infinity, g.max ?? Infinity);
    if (nv === value) return;
    setBusy(true);
    const ok = await tuneValue(id, nv);
    setBusy(false);
    if (ok) onSent?.(id, nv);
  };
  const step = g.step ?? (isInt ? Math.max(1, niceStep(value)) : niceStep(value));
  const chip = (label: string, v: number, title: string) => (
    <button type="button" className="sp-quick" disabled={ro || busy} onClick={() => send(v)} title={title} aria-label={`${g.name}: ${title}`}>
      {label}
    </button>
  );
  return (
    <div className="sp-gain">
      <span className="row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
        <span className="sp-gain-name" title={g.title}>
          {g.name}
        </span>
        {g.modified && (
          <span className="text-warn" title="Changed from the value in the code" aria-label="Changed from the value in the code">
            ●
          </span>
        )}
        {g.live && (
          <span className="badge info" title="A gain the robot code publishes as a live input. A change lasts until the robot app restarts; to keep it, change the value in the code.">
            Live (code)
          </span>
        )}
        {ro && (
          <span className="badge off" title={g.readOnlyReason}>
            Read-only
          </span>
        )}
        {busy && <span className="spinner" aria-label="Sending" />}
      </span>
      <div className="sp-stepper" role="group" aria-label={`${g.name} value`}>
        <button type="button" disabled={ro || busy} onClick={() => send(value - step)} title={`Minus ${step}`} aria-label={`${g.name}: minus ${step}`}>
          −
        </button>
        <NumberInput
          className="sp-stepper-input"
          value={value}
          onChange={send}
          disabled={ro || busy}
          width="auto"
          min={g.min}
          max={g.max}
          title={ro ? g.readOnlyReason : 'Type a value, then press Enter'}
          ariaLabel={g.name}
        />
        <button type="button" disabled={ro || busy} onClick={() => send(value + step)} title={`Plus ${step}`} aria-label={`${g.name}: plus ${step}`}>
          +
        </button>
      </div>
      <div className="sp-gain-quick">
        {quick === 'pid' && chip('×½', value * 0.5, 'halve')}
        {chip('−10%', value * 0.9, 'minus 10 percent')}
        {chip('+10%', value === 0 ? step : value * 1.1, 'plus 10 percent')}
        {quick === 'pid' && chip('×2', value === 0 ? step : value * 2, 'double')}
      </div>
    </div>
  );
}
