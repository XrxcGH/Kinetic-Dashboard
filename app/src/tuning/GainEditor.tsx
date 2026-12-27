// Inline editor for one controller gain: a rounded stepper (minus, value, plus) and quick percent chips; every change
// is sent live.  Where the value lives is the editor's source:
//   tunable  a numeric tunable (its id, "<Group>.<FIELD>", sent with store.tune); the default, from the `id` prop
//   topic    a writable gain topic the robot code publishes (Kinetic.pidf or Kinetic.gains: role 'gain'), sent with
//            store.setTopic; the `id` prop "topic:<name>" is the same source
//   test     a mechanism (or drive) gain of the tuning session, sent with testApply and then read back with testRead
//            through robot/testSession.ts (the robot applies it at once, also while a test runs)
// Optional extras for the Mechanisms wizard: a unit label on the row, a "power at 12 V" view of a volt gain, and a
// "Not saved" badge until the value is saved or written to code.  Existing callers (`id` + `quick`) are unchanged.
import { useEffect, useState } from 'react';
import type { TestTarget, TestValueTarget } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { markGainChange, testGateReason, testSession, useTestSession } from '../robot/testSession';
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

/**
 * Sends a gain live: a tunable with tune, a "topic:" gain with setTopic.  Shows a toast and returns false on failure.
 * Once the robot accepts a changed value, a `gain` mark ("kP 0.010 → 0.020") goes into the recording and onto the live
 * graphs (robot/testSession.ts markGainChange; test-session gains are marked by testSession.apply instead).
 */
export async function tuneValue(id: string, value: number): Promise<boolean> {
  try {
    const topic = topicGainName(id);
    const before = gainValue(id);
    const r = topic !== undefined ? await useRobot.getState().setTopic(topic, value) : await useRobot.getState().tune(id, value);
    if (!r.ok) throw new Error(r.error || 'refused');
    markGainChange(gainLabel(id), before, value, { source: topic !== undefined ? 'topic' : 'tunable' });
    return true;
  } catch (e) {
    notify(`Could not set ${gainLabel(id)}: ${errorText(e)}`, 'err');
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ sources

/** Where a gain's value lives and how a change is sent. */
export type GainValueSource =
  | { kind: 'tunable'; id: string }
  | { kind: 'topic'; name: string }
  | {
      kind: 'test';
      /** The value target testApply and testRead name (see mechanismGainTarget). */
      target: TestValueTarget;
      /** The gain's name on the row ("kP", "kG (kCos)"). */
      gain: string;
      /** The test target kind the robot must accept (default 'mechanism'). */
      testKind?: TestTarget['kind'];
      /**
       * The page holds the value and sends it again at each INIT, so a change that the end of the OpMode (Esc, STOP) or a
       * lost link cuts off still counts as sent.
       */
      keep?: boolean;
    };

/** The source of an `id` prop: "topic:<name>" is a topic, anything else a tunable id. */
export function sourceFromId(id: string): GainValueSource {
  const topic = topicGainName(id);
  return topic !== undefined ? { kind: 'topic', name: topic } : { kind: 'tunable', id };
}

/** A stable key for a source: the `id` prop form for tunables and topics, "test:<target id>" for the test session. */
export function sourceKey(src: GainValueSource): string {
  if (src.kind === 'tunable') return src.id;
  if (src.kind === 'topic') return `${TOPIC_GAIN_PREFIX}${src.name}`;
  return `test:${src.target.id}`;
}

/**
 * The testApply/testRead target of one mechanism gain in the tuning session: the robot takes the gain from the last
 * part of the path ("<mechanism>/kP") and the mechanism from the rest (MechanismTests.apply).  Applies at once.
 */
export function mechanismGainTarget(mechanism: string, gain: string, valid?: { min?: number; max?: number }): TestValueTarget {
  const path = `${mechanism}/${gain}`;
  return { id: path, path, kind: 'topic', applies: 'immediate', ...(valid ? { valid } : {}) };
}

function numberOf(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

type TestSource = Extract<GainValueSource, { kind: 'test' }>;

/** How long the robot's report that the tuning OpMode ended may take after it refused a command. */
const TESTS_ENDED_WAIT_MS = 500;

/** Whether the robot stopped taking tests of this kind (its OpMode ended, or the link did). */
async function testsEnded(kind: TestTarget['kind']): Promise<boolean> {
  const until = performance.now() + TESTS_ENDED_WAIT_MS;
  while (!testGateReason(useRobot.getState(), kind)) {
    if (performance.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 25));
  }
  return true;
}

/** Sends a test-session gain: testApply, then testRead to confirm what the robot holds.  Toast and false on failure. */
async function applyTestGain(src: TestSource, value: number): Promise<boolean> {
  const kind = src.testKind ?? 'mechanism';
  try {
    const r = await testSession.apply(src.target, value, kind);
    if (r.error) throw new Error(r.error);
    const back = await testSession.read(src.target, kind);
    if (back.error) throw new Error(back.error);
    return true;
  } catch (e) {
    if (src.keep && (await testsEnded(kind))) {
      notify(`${src.gain} ${value} is kept. The robot gets it at the next INIT.`, 'info');
      return true;
    }
    notify(`Could not set ${src.gain}: ${errorText(e)}`, 'err');
    return false;
  }
}

/** Sends a value to any source.  Shows a toast and returns false on failure. */
export function sendGain(src: GainValueSource, value: number): Promise<boolean> {
  if (src.kind === 'test') return applyTestGain(src, value);
  return tuneValue(sourceKey(src), value);
}

// ------------------------------------------------------------------------------------------------ view

/** What the editor shows, for a tunable, a topic, or a test-session gain. */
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
  units?: string;
  min?: number;
  max?: number;
  step?: number;
}

function finiteOrUndefined(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** The gain's view, or why there is none.  A hook: the same hooks run for every source kind. */
function useGainView(src: GainValueSource, initial: number | undefined): GainView | { missing: string } {
  const tunableId = src.kind === 'tunable' ? src.id : undefined;
  const topicName = src.kind === 'topic' ? src.name : undefined;
  const testId = src.kind === 'test' ? src.target.id : undefined;
  const field = useRobot((s) => (tunableId !== undefined ? s.tunableById[tunableId] : undefined));
  const topic = useRobot((s) => (topicName !== undefined ? s.topics[topicName] : undefined));
  const topicValue = useRobot((s) => (topicName !== undefined ? s.values[topicName] : undefined));
  const testEntry = useTestSession((s) => (testId !== undefined ? s.applies[testId] : undefined));

  if (src.kind === 'test') {
    const r = testEntry?.result;
    const value = numberOf(r?.readBack) ?? numberOf(r?.after) ?? initial;
    if (value === undefined) {
      if (testEntry?.pending) return { missing: 'Reading from the robot…' };
      return { missing: testEntry?.error ?? 'Not read from the robot yet' };
    }
    const valid = src.target.valid;
    return {
      name: src.gain,
      title: `${src.target.path}: applied on the robot for this tuning session`,
      value,
      isInt: false,
      readOnly: false,
      modified: false,
      live: false,
      min: finiteOrUndefined(valid?.min),
      max: finiteOrUndefined(valid?.max),
    };
  }
  if (src.kind === 'topic') {
    const name = src.name;
    if (!topic && topicValue === undefined) return { missing: 'Not on the robot' };
    const meta = topic?.meta;
    const value = typeof topicValue === 'number' ? topicValue : Number(topicValue ?? NaN);
    const step = finiteOrUndefined(meta?.step);
    return {
      name: nonEmpty(meta?.label) ?? (name.split('/').pop() ?? name),
      title: name,
      value: Number.isFinite(value) ? value : 0,
      isInt: false,
      readOnly: !topic?.writable,
      readOnlyReason: topic?.writable ? undefined : 'The robot code publishes it as a reading, not an input.',
      modified: false,
      live: true,
      units: nonEmpty(meta?.units),
      min: finiteOrUndefined(meta?.min),
      max: finiteOrUndefined(meta?.max),
      step: step && step > 0 ? step : undefined,
    };
  }
  if (!field) return { missing: 'Not on the robot' };
  const value = typeof field.value === 'number' ? field.value : Number(field.value);
  const step = finiteOrUndefined(field.step);
  return {
    name: field.name,
    title: `${field.id}${field.readOnly ? ` (read-only: ${field.readOnlyReason ?? ''})` : ''}`,
    value,
    isInt: field.type === 'int' || field.type === 'long',
    readOnly: !!field.readOnly,
    readOnlyReason: field.readOnlyReason,
    modified: field.modified,
    live: false,
    units: nonEmpty(field.units),
    min: finiteOrUndefined(field.min),
    max: finiteOrUndefined(field.max),
    step: step && step > 0 ? step : undefined,
  };
}

/** The "power at 12 V" number: volts ÷ 12, three significant digits. */
export function powerAt12VText(volts: number): string {
  const p = volts / 12;
  if (p === 0 || !Number.isFinite(p)) return '0';
  return Math.abs(p) >= 0.001 ? String(roundSig(p, 3)) : p.toExponential(2);
}

export interface GainEditorProps {
  /** A tunable id, or "topic:<name>" for a gain topic (today's callers).  Ignored when `source` is given. */
  id?: string;
  /** Where the value lives: a tunable, a topic, or the test session.  Default: from `id`. */
  source?: GainValueSource;
  quick: 'pid' | 'step';
  /** Called after the robot took a change, with the source key (the `id` for tunables and topics) and the value. */
  onSent?(id: string, value: number): void;
  /** Shown instead of the robot's name for the gain. */
  label?: string;
  /** Unit label on the row ("V", "V/(in/s)"); default: the tunable's or topic's units, if it has any. */
  units?: string;
  /** Also show the value as motor power at 12 V (value ÷ 12), for gains in volts. */
  powerAt12V?: boolean;
  /** Shows a "Not saved" badge: the value is applied on the robot but not saved or written to code yet. */
  unsaved?: boolean;
  /** Test source: the value shown until the robot has been read (for example the wizard's stored gain). */
  initial?: number;
}

export function GainEditor({ id, source, quick, onSent, label, units, powerAt12V, unsaved, initial }: GainEditorProps) {
  const src: GainValueSource = source ?? sourceFromId(id ?? '');
  const key = sourceKey(src);
  const g = useGainView(src, initial);
  const [busy, setBusy] = useState(false);

  // A test-session gain is read from the robot once when its row appears (quietly: the row shows why it has no value).
  const testTarget = src.kind === 'test' ? src.target : null;
  const testKind = src.kind === 'test' ? (src.testKind ?? 'mechanism') : null;
  const readKey = testTarget ? `${testTarget.id}|${testTarget.path}|${testTarget.kind}|${testKind}` : null;
  useEffect(() => {
    if (!testTarget || !testKind) return;
    if (testSession.getState().applies[testTarget.id]) return;
    testSession.read(testTarget, testKind).catch(() => {
      /* the row shows the reason */
    });
  }, [readKey]); // readKey stands for the target (a new object on every render)

  const unitBadge = (text: string | undefined) =>
    text ? (
      <span className="hint mono" title="Units">
        {text}
      </span>
    ) : null;

  if ('missing' in g) {
    return (
      <div className="sp-gain">
        <span className="row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
          <span className="sp-gain-name muted" title={src.kind === 'test' ? src.target.path : key}>
            {label ?? (src.kind === 'test' ? src.gain : gainLabel(key))}
          </span>
          {unitBadge(units)}
        </span>
        <span className="hint">{g.missing}</span>
      </div>
    );
  }
  const name = label ?? g.name;
  const unitText = units ?? g.units;
  const { value, isInt, readOnly: ro } = g;
  const send = async (v: number) => {
    let nv = isInt ? Math.round(v) : roundSig(v, 8);
    if (g.min !== undefined || g.max !== undefined) nv = clamp(nv, g.min ?? -Infinity, g.max ?? Infinity);
    if (nv === value) return;
    setBusy(true);
    const ok = await sendGain(src, nv);
    setBusy(false);
    if (ok) onSent?.(key, nv);
  };
  const step = g.step ?? (isInt ? Math.max(1, niceStep(value)) : niceStep(value));
  const chip = (text: string, v: number, title: string) => (
    <button type="button" className="sp-quick" disabled={ro || busy} onClick={() => send(v)} title={title} aria-label={`${name}: ${title}`}>
      {text}
    </button>
  );
  return (
    <div className="sp-gain">
      <span className="row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
        <span className="sp-gain-name" title={g.title}>
          {name}
        </span>
        {unitBadge(unitText)}
        {/* The dot keeps its place while the gain is unchanged, so every stepper of the list starts at the same x. */}
        <span
          className="text-warn"
          style={g.modified ? undefined : { visibility: 'hidden' }}
          title="Changed from the value in the code"
          role="img"
          aria-label="Changed from the value in the code"
        >
          ●
        </span>
        {g.live && (
          <span className="badge info" title="A gain the robot code publishes as a live input. A change lasts until the robot app restarts; to keep it, change the value in the code.">
            Live (code)
          </span>
        )}
        {unsaved && (
          <span className="badge warn" title="Applied on the robot, but not saved or written to the code yet. It is lost when the robot app restarts.">
            Not saved
          </span>
        )}
        {ro && (
          <span className="badge off" title={g.readOnlyReason}>
            Read-only
          </span>
        )}
        {busy && <span className="spinner" aria-label="Sending" />}
      </span>
      <div className="sp-stepper" role="group" aria-label={`${name} value`}>
        <button type="button" disabled={ro || busy || value <= (g.min ?? -Infinity)} onClick={() => send(value - step)} title={`Minus ${step}`} aria-label={`${name}: Minus ${step}`}>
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
          ariaLabel={unitText ? `${name} (${unitText})` : name}
        />
        <button type="button" disabled={ro || busy || value >= (g.max ?? Infinity)} onClick={() => send(value + step)} title={`Plus ${step}`} aria-label={`${name}: Plus ${step}`}>
          +
        </button>
      </div>
      {powerAt12V && (
        <span className="hint mono" style={{ flex: '1 1 100%', minWidth: 0 }} title="The same gain as motor power with a 12 V battery (volts ÷ 12)">
          = {powerAt12VText(value)} power at 12 V
        </span>
      )}
      <div className="sp-gain-quick">
        {quick === 'pid' && chip('×½', value * 0.5, 'Halve')}
        {chip('−10%', value * 0.9, 'Minus 10 percent')}
        {chip('+10%', value === 0 ? step : value * 1.1, 'Plus 10 percent')}
        {quick === 'pid' && chip('×2', value === 0 ? step : value * 2, 'Double')}
      </div>
    </div>
  );
}
