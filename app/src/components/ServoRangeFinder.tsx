// Servo range finder: one positional servo through the built-in "Kinetic
// Device Tester" OpMode.  The commanded position with a slider (0.005 steps) and fine jog (0.005 and 0.01), quick
// positions, Mark min and Mark max (later commands are clamped to the marked range, here and on the robot through hwSet
// servoMin and servoMax), named positions (uppercase Java constants, unique; Copy as Java, nothing sent), "Go limp" (PWM
// off: the safe state), the optional PWM range of a ServoImplEx behind a warning, and analog feedback when a feedback
// servo's wire is configured as an analog input.  getPosition() is shown as "commanded": a standard servo reports the
// last command, not where it is.  Used by the Hardware page's servo cards and the Mechanisms wizard's Servo positions
// Calibrate step; the numbers are in servoRange.ts.  Nothing is sent while `reason` says why it cannot be (no tester,
// no live connection, or competition mode: R704).
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { HwSetCmd } from '@shared/protocol';
import { useRobot, useTopicValue } from '../robot/store';
import { OFF_NOT_RESPONDING } from '../robot/opMode';
import { HW_PREFIX } from '../robot/hw';
import { askConfirm } from './Modal';
import { notify, notifyError } from './toast';
import { Icon } from './panelKit';
import { errorText } from '../lib/text';
import { numberProblem, parseDecimal } from '../lib/num';
import { NumberBox } from './NumberBox';
import {
  PWM_DEFAULT,
  PWM_US,
  SERVO_JOG_STEPS,
  SERVO_QUICK,
  addPreset,
  clampCommands,
  clampToRange,
  feedbackPosition,
  jogPosition,
  markRange,
  posText,
  presetProblems,
  presetsJava,
  pwmCommands,
  pwmRangeProblem,
  pwmWiderThanDefault,
  rangeFromMarks,
  type PwmRange,
  type ServoMarks,
  type ServoPreset,
  type ServoRange,
} from './servoRange';
import './panelKit.css';
import './servoRange.css';

export type HwProp = HwSetCmd['prop'];

/**
 * One device command through a checked request: a refusal or a lost connection is an error toast that starts with
 * `what` (unless `quiet`, for a try that will be repeated).  True when the robot accepted it.
 */
export async function requestHw(name: string, prop: HwProp, value: number | undefined, what: string, quiet = false): Promise<boolean> {
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name, prop, value }, 2000);
    if (r.ok) return true;
    if (!quiet) notify(`${what}: ${r.error ?? 'refused'}`, 'err');
  } catch (e) {
    if (!quiet) notify(`${what}: ${errorText(e)}`, 'err');
  }
  return false;
}

function sendHw(name: string, prop: HwProp, value?: number) {
  return useRobot.getState().send({ t: 'hwSet', name, prop, value });
}

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// ------------------------------------------------------------------------------------------------ the commanded position

export interface ServoCommand {
  name: string;
  /** This card's last command (null until it sent one). */
  pos: number | null;
  /** The robot's HW/<servo>/position (getPosition(): also the last command, from whoever sent it). */
  live: number | null;
  /** Where the servo was told to go: this card's last command, else the robot's reading. */
  from: number | null;
  /** Moves the servo (clamped): 'drag' sends at most every 80 ms unchecked; anything else is a checked request. */
  move(value: number, how?: 'drag' | 'release' | 'click'): void;
  /** Records a position another sender (Identify) left the servo at. */
  setPos(value: number): void;
}

/** The commanded position of one servo, clamped to `range` (the marked range, or null). */
export function useServoCommand(name: string, range: ServoRange | null): ServoCommand {
  const [pos, setPos] = useState<number | null>(null);
  const live = finite(useTopicValue(`${HW_PREFIX}${name}/position`));
  const last = useRef(0);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const move = (value: number, how: 'drag' | 'release' | 'click' = 'click') => {
    const p = clampToRange(value, rangeRef.current);
    setPos(p);
    const now = performance.now();
    if (how === 'drag') {
      if (now - last.current > 80) {
        last.current = now;
        sendHw(name, 'position', p);
      }
      return;
    }
    last.current = now;
    // refused or lost: the servo was not told to go there, so a jog starts from the robot's reading again
    void requestHw(name, 'position', p, name).then((ok) => {
      if (!ok) setPos((at) => (at === p ? null : at));
    });
  };
  return { name, pos, live, from: pos ?? live, move, setPos };
}

/** Track fill of a .srf-range slider from fraction a to fraction b (0..1), lined up with the thumb's center. */
function trackFill(a: number, b: number): CSSProperties {
  const at = (f: number) => `calc(11px + (100% - 22px) * ${Math.max(0, Math.min(1, f)).toFixed(4)})`;
  return { ['--srf-a' as string]: at(Math.min(a, b)), ['--srf-b' as string]: at(Math.max(a, b)) } as CSSProperties;
}

// ------------------------------------------------------------------------------------------------ the finder

export interface ServoRangeFinderProps {
  cmd: ServoCommand;
  /** Why nothing can be sent now (null: it can), and the id of the text that says so. */
  reason: string | null;
  describedBy?: string;
  /** The tester's guard has a latched fault: PWM on and a new PWM range are refused until Clear. */
  faulted?: boolean;
  marks: ServoMarks;
  onMarks(m: ServoMarks): void;
  presets: readonly ServoPreset[];
  onPresets(p: ServoPreset[]): void;
  /** The configuration's analog inputs (a feedback servo's wire); the feedback picker shows only when there are some. */
  analogInputs?: readonly string[];
  feedback?: string | null;
  onFeedback?(name: string | null): void;
  /** On a device card: named positions, feedback, and PWM are folded into one "More" disclosure. */
  compact?: boolean;
}

export function ServoRangeFinder({
  cmd,
  reason,
  describedBy,
  faulted = false,
  marks,
  onMarks,
  presets,
  onPresets,
  analogInputs = [],
  feedback = null,
  onFeedback,
  compact = false,
}: ServoRangeFinderProps) {
  const { name, from } = cmd;
  const marked = rangeFromMarks(marks);
  const range = marked.ok ? marked.range : null;
  const ready = reason == null;
  const shown = from ?? 0.5;
  const noStart = from == null ? 'Set a position first (slider or a quick position): a jog or a mark starts from where the servo was told to go' : null;
  const jogReason = reason ?? noStart;
  const [pwmOn, setPwmOn] = useState<boolean | null>(null);

  // the robot's clamp follows the marked range (sent again after the tester restarts: it forgets the clamp at stop)
  useClampSync(name, range, ready);

  const move = (v: number, how?: 'drag' | 'release' | 'click') => {
    cmd.move(v, how);
    setPwmOn(null);
  };
  const jog = (delta: number) => {
    if (from == null) return;
    move(jogPosition(from, delta, range));
  };
  const mark = (which: 'min' | 'max') => {
    if (from == null) return;
    onMarks(markRange(marks, which, from));
  };
  const limp = async (on: boolean) => {
    if (await requestHw(name, 'pwmEnable', on ? 1 : 0, on ? `${name} PWM on` : `${name} go limp`)) setPwmOn(on);
  };

  const more = (
    <>
      <PresetList cmd={cmd} reason={reason} describedBy={describedBy} range={range} presets={presets} onPresets={onPresets} />
      {analogInputs.length > 0 && onFeedback && <Feedback name={name} analogInputs={analogInputs} feedback={feedback} onFeedback={onFeedback} />}
      <PwmRangeControl name={name} reason={reason} describedBy={describedBy} faulted={faulted} />
    </>
  );

  return (
    <div className="srf" data-servo-range={name}>
      <div className="srf-now">
        <span className="srf-label">Commanded</span>
        <span className="srf-value">{from == null ? '—' : posText(from)}</span>
      </div>
      <p className="srf-hint">getPosition() is the last command, not a measurement: a standard servo cannot report where it is.</p>
      <input
        type="range"
        className="srf-range"
        min={0}
        max={1}
        step={SERVO_JOG_STEPS[0]}
        value={shown}
        disabled={!!reason}
        aria-describedby={reason ? describedBy : undefined}
        onChange={(e) => move(Number(e.target.value), 'drag')}
        onPointerUp={(e) => move(Number((e.target as HTMLInputElement).value), 'release')}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) move(Number((e.target as HTMLInputElement).value), 'release');
        }}
        style={range ? trackFill(range.min, range.max) : trackFill(0, shown)}
        aria-label={`${name} commanded position`}
        aria-valuetext={`${posText(shown)}${range ? `, marked range ${posText(range.min)} to ${posText(range.max)}` : ''}`}
      />
      <div className="srf-row" role="group" aria-label={`${name} fine jog`}>
        {[-SERVO_JOG_STEPS[1], -SERVO_JOG_STEPS[0], SERVO_JOG_STEPS[0], SERVO_JOG_STEPS[1]].map((d) => (
          <button
            type="button"
            key={d}
            className="btn small srf-chip"
            disabled={!!jogReason}
            aria-describedby={reason ? describedBy : undefined}
            title={jogReason ?? `Move ${d > 0 ? 'up' : 'down'} by ${Math.abs(d)}`}
            aria-label={`Jog ${name} ${d > 0 ? 'up' : 'down'} ${Math.abs(d)}`}
            onClick={() => jog(d)}
          >
            {d > 0 ? '+' : '−'}
            {Math.abs(d)}
          </button>
        ))}
      </div>
      <div className="srf-row" role="group" aria-label={`${name} quick positions`}>
        {SERVO_QUICK.map((q) => (
          <button
            type="button"
            key={q}
            className={`btn small srf-chip ${from === clampToRange(q, range) ? 'on' : ''}`}
            disabled={!!reason}
            aria-describedby={reason ? describedBy : undefined}
            onClick={() => move(q)}
            aria-label={`Move ${name} to ${q}${range && clampToRange(q, range) !== q ? ` (clamped to ${posText(clampToRange(q, range))})` : ''}`}
          >
            {q}
          </button>
        ))}
      </div>
      <div className="srf-marks" role="group" aria-label={`${name} range`}>
        <div className="srf-row">
          <button type="button" className="btn small" disabled={from == null} title={noStart ?? 'Marks the commanded position as the low end'} onClick={() => mark('min')} data-srf-mark="min">
            Mark min
          </button>
          <button type="button" className="btn small" disabled={from == null} title={noStart ?? 'Marks the commanded position as the high end'} onClick={() => mark('max')} data-srf-mark="max">
            Mark max
          </button>
          {(marks.min != null || marks.max != null) && (
            <button type="button" className="btn ghost small" onClick={() => onMarks({ min: null, max: null })} title="Forget both marks: commands are no longer clamped">
              Clear the marks
            </button>
          )}
        </div>
        <dl className="srf-facts">
          <div>
            <dt>Min</dt>
            <dd>{marks.min == null ? 'Not marked' : posText(marks.min)}</dd>
          </div>
          <div>
            <dt>Max</dt>
            <dd>{marks.max == null ? 'Not marked' : posText(marks.max)}</dd>
          </div>
        </dl>
        <p className={`srf-hint ${marked.ok ? 'srf-ok' : ''}`} aria-live="polite">
          {marked.ok ? (
            <>
              <span className="srf-ok-mark" aria-hidden>
                ✓
              </span>{' '}
              Clamped: every command stays from {posText(range!.min)} to {posText(range!.max)}. Clear the marks to move outside them.
            </>
          ) : (
            marked.why
          )}
        </p>
      </div>
      <div className="srf-row">
        <button
          type="button"
          className="btn small"
          disabled={!!reason && reason !== OFF_NOT_RESPONDING} // off always goes out (robot/silentGate.ts)
          aria-describedby={reason ? describedBy : undefined}
          onClick={() => void limp(false)}
          title="Turns the servo's PWM signal off: it stops holding and can be moved by hand (the safe state)"
          data-srf-limp
        >
          <Icon name="power" size={14} /> Go limp (PWM off)
        </button>
        {pwmOn === false && (
          <button
            type="button"
            className="btn ghost small"
            disabled={!!reason || faulted}
            title={faulted ? 'The guard stopped the tester: press Clear in the fault message first' : 'Turns the PWM signal back on: the servo holds its commanded position'}
            onClick={() => void limp(true)}
          >
            PWM on
          </button>
        )}
      </div>
      {pwmOn === false && <p className="srf-hint">PWM is off: the servo is limp. Press PWM on, or move the servo, to make it hold a position again.</p>}
      {compact ? (
        <details className="sp-details srf-more">
          <summary>Positions, feedback, and PWM</summary>
          <div className="sp-details-body srf-more-body">{more}</div>
        </details>
      ) : (
        <div className="srf-more-body">{more}</div>
      )}
    </div>
  );
}

/**
 * Sends the marked range as the robot's clamp (servoMin, servoMax) while it can; again after a tester restart.  With no
 * marks the clamp is taken off once, quietly: the other page that uses the finder (the wizard's Servo positions step or
 * the Hardware page) may have left one on this tester run.
 */
function useClampSync(name: string, range: ServoRange | null, ready: boolean) {
  const key = range ? `${range.min}:${range.max}` : '';
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) {
      sent.current = null;
      return;
    }
    if (sent.current === key) return;
    sent.current = key;
    let cancelled = false;
    let done = false;
    let retry: number | undefined;
    // the robot reports INIT a moment before the tester takes commands: a refusal is tried again (twice, 500 ms apart)
    const attempt = async (left: number) => {
      for (const [prop, v] of clampCommands(range)) {
        if (cancelled) return;
        if (!(await requestHw(name, prop, v, `${name} range`, left > 0 || !key))) {
          if (cancelled) return;
          if (left > 0) retry = window.setTimeout(() => void attempt(left - 1), 500);
          else if (sent.current === key) sent.current = null;
          return;
        }
      }
      done = true;
    };
    void attempt(2);
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
      // cut short (a remount, or the range changed mid-way): the next run sends the whole clamp again
      if (!done && sent.current === key) sent.current = null;
    };
  }, [name, key, ready]);
}

// ------------------------------------------------------------------------------------------------ named positions

function PresetList({
  cmd,
  reason,
  describedBy,
  range,
  presets,
  onPresets,
}: {
  cmd: ServoCommand;
  reason: string | null;
  describedBy?: string;
  range: ServoRange | null;
  presets: readonly ServoPreset[];
  onPresets(p: ServoPreset[]): void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const problems = presetProblems(presets, range);
  const { name, from } = cmd;
  const save = () => {
    if (from == null) return setWhy('Move the servo first: a position is saved where it was told to go.');
    const r = addPreset(presets, text, from);
    if (!r.ok) return setWhy(r.why);
    onPresets(r.presets);
    setText('');
    setWhy(null);
  };
  const copy = () => {
    // nothing is sent: the constants go to the clipboard for the team's code
    navigator.clipboard.writeText(presetsJava(name, range, presets)).then(
      () => notify(`Copied ${name}'s positions as Java constants.`, 'ok'),
      (e) => notifyError('Could not copy the positions', e),
    );
  };
  return (
    <section className="srf-section" aria-labelledby={`${id}-t`}>
      <h4 className="srf-sub" id={`${id}-t`}>
        Named positions
      </h4>
      {presets.length > 0 ? (
        <ul className="srf-presets">
          {presets.map((p, i) => (
            <li key={`${p.name}-${i}`}>
              <span className="srf-preset-name" title={p.name}>
                {p.name}
              </span>
              <span className="srf-preset-value">{posText(p.value)}</span>
              <button
                type="button"
                className="btn small"
                disabled={!!reason}
                aria-describedby={reason ? describedBy : undefined}
                onClick={() => cmd.move(p.value)}
                aria-label={`Move ${name} to ${p.name}, ${posText(clampToRange(p.value, range))}`}
              >
                Go
              </button>
              <button type="button" className="btn ghost small srf-icon-btn" onClick={() => onPresets(presets.filter((_, j) => j !== i))} aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`}>
                <Icon name="x" size={14} />
              </button>
              {problems[i] && (
                <span className="sp-warn srf-preset-warn">
                  <span aria-hidden>▲</span>
                  <span>{problems[i]}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="srf-hint">None yet. Move the servo to a position your code uses, name it, and save it.</p>
      )}
      <form
        className="srf-add"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          id={`${id}-name`}
          className="input small mono"
          value={text}
          placeholder="Name"
          aria-label={`Name for ${name}'s commanded position`}
          aria-describedby={`${id}-rule`}
          aria-invalid={why ? true : undefined}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setWhy(null);
          }}
        />
        <button type="submit" className="btn small" disabled={!text.trim() || from == null} title={from == null ? 'Move the servo first' : undefined}>
          <Icon name="plus" size={14} /> Save {from == null ? 'position' : posText(from)}
        </button>
      </form>
      <p className="srf-hint" id={`${id}-rule`}>
        Names become Java constants: capital letters, digits, and underscores (low basket becomes LOW_BASKET).
      </p>
      {why && (
        <p className="sp-warn" role="alert">
          <span aria-hidden>▲</span>
          <span>{why}</span>
        </p>
      )}
      {(presets.length > 0 || range) && (
        <div className="srf-row">
          <button type="button" className="btn ghost small" onClick={copy} title="Copies the range and the named positions as Java constants (nothing is sent)">
            <Icon name="copy" size={14} /> Copy as Java
          </button>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ analog feedback

function Feedback({
  name,
  analogInputs,
  feedback,
  onFeedback,
}: {
  name: string;
  analogInputs: readonly string[];
  feedback: string | null;
  onFeedback(name: string | null): void;
}) {
  const id = useId();
  const pick = feedback && analogInputs.includes(feedback) ? feedback : null;
  const volts = finite(useTopicValue(pick ? `${HW_PREFIX}${pick}/voltage` : undefined));
  const measured = feedbackPosition(volts);
  return (
    <section className="srf-section" aria-labelledby={`${id}-t`}>
      <h4 className="srf-sub" id={`${id}-t`}>
        Feedback
      </h4>
      <label className="srf-field" htmlFor={`${id}-pick`}>
        <span className="srf-label">Feedback wire</span>
        <select id={`${id}-pick`} className="select small" value={pick ?? ''} onChange={(e) => onFeedback(e.target.value || null)}>
          <option value="">None (a standard servo)</option>
          {analogInputs.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      {pick && (
        <p className="srf-hint" aria-live="polite">
          {measured != null
            ? `Measured: ${posText(measured)} (${volts!.toFixed(2)} V on ${pick}, 0 to 3.3 V).`
            : `No reading from ${pick} yet. Turn on device readings; analog inputs need a Kinetic robot library that reads them.`}
        </p>
      )}
      {!pick && <p className="srf-hint">A feedback servo (for example one with a fourth wire) reports where it really is through an analog input.</p>}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ PWM range

function PwmRangeControl({ name, reason, describedBy, faulted }: { name: string; reason: string | null; describedBy?: string; faulted: boolean }) {
  const id = useId();
  const [applied, setApplied] = useState<PwmRange>(PWM_DEFAULT);
  const [low, setLow] = useState(String(PWM_DEFAULT.low));
  const [high, setHigh] = useState(String(PWM_DEFAULT.high));
  const [busy, setBusy] = useState(false);
  // the robot puts the servo's range back when the tester stops
  useEffect(() => {
    if (reason) setApplied(PWM_DEFAULT);
  }, [reason]);
  const draft: PwmRange = { low: Math.round(parseDecimal(low)), high: Math.round(parseDecimal(high)) };
  const problem = low.trim() && high.trim() ? numberProblem(low) || numberProblem(high) || pwmRangeProblem(draft) : 'Type both ends in microseconds.';
  const why = reason ?? (faulted ? 'The guard stopped the tester: press Clear in the fault message first' : null);
  const apply = async (to: PwmRange) => {
    if (pwmRangeProblem(to)) return;
    if (pwmWiderThanDefault(to)) {
      const ok = await askConfirm({
        title: `Widen ${name}'s PWM range?`,
        message: `${to.low} to ${to.high.toLocaleString('en-US')} µs is wider than the usual ${PWM_US.defaultLow} to ${PWM_US.defaultHigh.toLocaleString('en-US')} µs. Only a servo made for a wider range can use it: others drive into their own stops, stall, and can burn out. Move it in small steps and watch it.`,
        okLabel: 'Use this range',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      let now = applied;
      for (const [prop, v] of pwmCommands(applied, to)) {
        if (!(await requestHw(name, prop, v, `${name} PWM range`))) break;
        now = prop === 'pwmLow' ? { ...now, low: v } : { ...now, high: v };
        setApplied(now);
      }
    } finally {
      setBusy(false);
    }
  };
  const isDefault = applied.low === PWM_DEFAULT.low && applied.high === PWM_DEFAULT.high;
  return (
    <details className="sp-details srf-pwm">
      <summary>PWM range (advanced)</summary>
      <div className="sp-details-body srf-section">
        <p className="sp-warn">
          <span aria-hidden>▲</span>
          <span>
            Only for a servo whose maker gives a wider pulse range. A range the servo cannot take drives it into its own stops, where it stalls and can burn out. The
            range goes back when the tester stops.
          </span>
        </p>
        <div className="srf-row srf-pwm-fields">
          <label className="srf-field" htmlFor={`${id}-lo`}>
            <span className="srf-label">Low</span>
            <NumberBox id={`${id}-lo`} className="input small mono srf-us" min={PWM_US.min} max={PWM_US.max} text={low} onText={setLow} aria-describedby={`${id}-rule`} />
            <span className="srf-unit">µs</span>
          </label>
          <label className="srf-field" htmlFor={`${id}-hi`}>
            <span className="srf-label">High</span>
            <NumberBox id={`${id}-hi`} className="input small mono srf-us" min={PWM_US.min} max={PWM_US.max} text={high} onText={setHigh} aria-describedby={`${id}-rule`} />
            <span className="srf-unit">µs</span>
          </label>
        </div>
        <p className="srf-hint" id={`${id}-rule`}>
          {PWM_US.min} to {PWM_US.max.toLocaleString('en-US')} µs; the usual range is {PWM_US.defaultLow} to {PWM_US.defaultHigh.toLocaleString('en-US')} µs. Now:{' '}
          {applied.low} to {applied.high.toLocaleString('en-US')} µs{isDefault ? ' (the usual range)' : ''}.
        </p>
        {problem && low.trim() && high.trim() && (
          <p className="sp-warn">
            <span aria-hidden>▲</span>
            <span>{problem}</span>
          </p>
        )}
        <div className="srf-row">
          <button
            type="button"
            className={`btn small ${busy ? 'busy' : ''}`}
            disabled={!!why || !!problem || busy || (draft.low === applied.low && draft.high === applied.high)}
            aria-describedby={reason ? describedBy : undefined}
            title={why ?? undefined}
            onClick={() => void apply(draft)}
          >
            Apply the range
          </button>
          <button
            type="button"
            className="btn ghost small"
            disabled={!!why || busy || isDefault}
            title={why ?? undefined}
            onClick={() => {
              setLow(String(PWM_DEFAULT.low));
              setHigh(String(PWM_DEFAULT.high));
              void apply(PWM_DEFAULT);
            }}
          >
            Use the usual range
          </button>
        </div>
      </div>
    </details>
  );
}

