// The per-pad tests inside a pad card (CONTROLLERS-SPEC section 5.4): the "press every button" checklist, the stick
// drift and deadzone check, and the stick and trigger range check.  The state machines are the pure checks.ts; this
// component feeds them the live samples the card receives (feed() on the handle: refs only, a React render only when
// a state changes) and says every result in words plus an icon, never color alone.  Checklist milestones and the drift
// verdict are always announced (a polite live region), independent of "Announce presses".
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ControlId } from '@shared/protocol';
import type { PadInput } from '../types';
import type { FamilyDef } from '../families.ts';
import { controlName } from '../families.ts';
import {
  DRIFT_IDLE, checklistProgress, checklistStep, driftCountdown, driftStep, driftVerdict, markNotApplicable, newChecklist, newRange,
  rangeStep, startDrift, stickProgressText, stickRange, SECTORS, type ChecklistState, type DriftState, type RangeState, type StickId,
} from '../checks.ts';
import { fmtValue } from '../text.ts';
import { Icon } from '../../components/icons';
import { NumberInput } from '../../components/pickers';

export interface TestHandle {
  /** One live sample (now = performance.now()). */
  feed(input: PadInput, now: number): void;
}

export interface TestPanelProps {
  family: FamilyDef;
  /** "Gamepad 1": names the regions for screen readers. */
  padLabel: string;
  deadzone: number;
  onDeadzone(v: number): void;
  /** The controls the checklist has seen (the diagram draws a check badge on each). */
  onSeen(seen: ReadonlySet<string>): void;
  /** The drift check is sampling (the diagram turns a stick dot outside the deadzone amber). */
  onDriftActive(active: boolean): void;
}

const STICK_NAMES: Record<StickId, string> = { left_stick: 'Left stick', right_stick: 'Right stick' };
const STICKS: StickId[] = ['left_stick', 'right_stick'];

/** 8 ring segments, filled where the stick reached the edge (a text count says the same). */
function RangeRing({ best, label }: { best: readonly number[]; label: string }) {
  const r = stickRange(best);
  const segs = Array.from({ length: SECTORS }, (_, i) => {
    // sector 0 = right, counter-clockwise on screen (2 = up)
    const a0 = (-(i - 0.5) * 2 * Math.PI) / SECTORS;
    const a1 = (-(i + 0.5) * 2 * Math.PI) / SECTORS;
    const R = 15;
    const p = (a: number) => `${(18 + R * Math.cos(a)).toFixed(2)} ${(18 + R * Math.sin(a)).toFixed(2)}`;
    return <path key={i} d={`M${p(a0 - 0.08)} A${R} ${R} 0 0 0 ${p(a1 + 0.08)}`} className={best[i] >= 0.95 ? 'ctl-ring-on' : 'ctl-ring-off'} />;
  });
  return (
    <div className="ctl-range-item">
      <svg width={36} height={36} viewBox="0 0 36 36" aria-hidden="true" focusable="false" className="ctl-range-ring">
        {segs}
      </svg>
      <div className="ctl-range-text">
        <span className="ctl-test-name">{label}</span>
        <span className={r.pass ? 'text-go' : 'hint'}>
          {r.pass && (
            <>
              <Icon name="check" size={13} />{' '}
            </>
          )}
          {r.text}
        </span>
      </div>
    </div>
  );
}

const TRIGGER_TEXT = { start: 'Squeeze it all the way', full: 'Now let go', done: 'Full range' } as const;

export const TestPanel = forwardRef<TestHandle, TestPanelProps>(function TestPanel({ family, padLabel, deadzone, onDeadzone, onSeen, onDriftActive }, ref) {
  const [checklist, setChecklist] = useState<ChecklistState>(() => newChecklist(family));
  const [drift, setDrift] = useState<DriftState>(DRIFT_IDLE);
  const [range, setRange] = useState<RangeState>(newRange);
  const uid = useId();
  const [announce, setAnnounce] = useState('');
  const [now, setNow] = useState(() => performance.now());
  const checklistRef = useRef(checklist);
  const driftRef = useRef(drift);
  const rangeRef = useRef(range);
  const lastInput = useRef<PadInput | null>(null);

  const say = useCallback((msgs: string[]) => {
    if (msgs.length) setAnnounce(msgs[msgs.length - 1]);
  }, []);

  // a new family is a new checklist (the results are per pad, per source, and per family)
  useEffect(() => {
    const c = newChecklist(family);
    checklistRef.current = c;
    setChecklist(c);
  }, [family]);

  useEffect(() => {
    onSeen(new Set(Object.keys(checklist.seen)));
  }, [checklist.seen, onSeen]);

  const driftActive = drift.phase === 'letGo' || drift.phase === 'sampling';
  useEffect(() => onDriftActive(drift.phase === 'sampling'), [drift.phase, onDriftActive]);

  const stepDrift = useCallback(
    (t: number) => {
      const cur = driftRef.current;
      if (cur.phase !== 'letGo' && cur.phase !== 'sampling') return;
      const input = lastInput.current ?? { axes: { lx: 0, ly: 0, rx: 0, ry: 0 }, triggers: { lt: 0, rt: 0 }, buttons: {} };
      const next = driftStep(cur, t, input);
      if (next === cur) return;
      driftRef.current = next;
      if (next.phase !== cur.phase) setDrift(next);
      if (next.phase === 'done' && next.result) {
        const l = driftVerdict(next.result.left, deadzone);
        const r = driftVerdict(next.result.right, deadzone);
        setDrift(next);
        say([`Left stick: ${l.text} Right stick: ${r.text}`]);
      }
    },
    [deadzone, say],
  );

  // the drift check runs on the clock too: the robot sends a sample only when a value changes
  useEffect(() => {
    if (!driftActive) return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      stepDrift(t);
    }, 100);
    return () => clearInterval(id);
  }, [driftActive, stepDrift]);

  useImperativeHandle(
    ref,
    () => ({
      feed(input, t) {
        lastInput.current = input;
        const c = checklistStep(checklistRef.current, input);
        if (c.state !== checklistRef.current) {
          checklistRef.current = c.state;
          setChecklist(c.state);
          say(c.events);
        }
        const r = rangeStep(rangeRef.current, input);
        if (r !== rangeRef.current) {
          rangeRef.current = r;
          setRange(r);
        }
        stepDrift(t);
      },
    }),
    [say, stepDrift],
  );

  const resetChecklist = () => {
    const c = newChecklist(family);
    checklistRef.current = c;
    setChecklist(c);
    const r = newRange();
    rangeRef.current = r;
    setRange(r);
    say(['Checklist reset']);
  };

  const toggleNa = (id: ControlId) => {
    const r = markNotApplicable(checklistRef.current, id, !checklistRef.current.na[id]);
    checklistRef.current = r.state;
    setChecklist(r.state);
    say(r.events);
  };

  const runDrift = () => {
    const d = startDrift(performance.now());
    driftRef.current = d;
    setDrift(d);
    setNow(performance.now());
    say(['Let go of both sticks']);
  };

  const progress = checklistProgress(checklist);
  const countdown = driftCountdown(drift, now);
  // "Not applicable" goes away when its control is seen: if it had the focus, the focus moves to the checklist heading
  // instead of falling to the top of the window.
  const chkHeadRef = useRef<HTMLHeadingElement>(null);
  const naFocus = useRef<ControlId | null>(null);
  useLayoutEffect(() => {
    const id = naFocus.current;
    if (!id || !checklist.seen[id]) return;
    naFocus.current = null;
    if (!document.activeElement || document.activeElement === document.body) chkHeadRef.current?.focus({ preventScroll: true });
  });

  return (
    <div className="ctl-test" role="region" aria-label={`${padLabel} tests`}>
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>

      <section className="ctl-test-sec" aria-labelledby={`${uid}-chk`}>
        <div className="ctl-test-head">
          <h3 id={`${uid}-chk`} ref={chkHeadRef} tabIndex={-1}>
            Press every button
          </h3>
          {progress.done ? (
            <span className="badge ok">
              <Icon name="check" size={13} />
              All controls work
            </span>
          ) : (
            <span className="badge">{progress.text}</span>
          )}
          <button type="button" className="btn small ghost ctl-test-reset" onClick={resetChecklist}>
            <Icon name="undo" size={14} />
            Reset
          </button>
        </div>
        <ul className="ctl-check-list">
          {checklist.items.map((item) => {
            const seen = !!checklist.seen[item.id];
            const na = !!checklist.na[item.id];
            const name = controlName(family, item.id);
            const sub = item.kind === 'stick' && !seen ? stickProgressText(checklist, item.id as StickId) : null;
            return (
              <li key={item.id} className={`ctl-check ${seen ? 'seen' : ''} ${na ? 'na' : ''}`}>
                <span className="ctl-check-mark" aria-hidden="true">
                  {seen ? <Icon name="check" size={13} /> : na ? <Icon name="minus" size={13} /> : null}
                </span>
                <span className="ctl-check-name">
                  {name}
                  <span className="ctl-check-state">{seen ? 'Seen' : na ? 'Not applicable' : sub ?? 'Not seen yet'}</span>
                </span>
                {!seen && (
                  <button type="button" className="btn small ghost ctl-check-na" aria-pressed={na} onClick={() => toggleNa(item.id)} onFocus={() => (naFocus.current = item.id)} onBlur={(e) => { if (e.relatedTarget) naFocus.current = null; }} title={na ? `Count ${name} again` : `${name} is not on this controller`}>
                    {na ? 'Count it' : 'Not applicable'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="ctl-test-sec" aria-labelledby={`${uid}-drift`}>
        <div className="ctl-test-head">
          <h3 id={`${uid}-drift`}>Stick drift</h3>
          <label className="ctl-dz">
            <span>Deadzone</span>
            <NumberInput value={deadzone} onChange={(v) => onDeadzone(Math.round(v * 100) / 100)} step={0.01} min={0} max={0.5} width={76} ariaLabel={`${padLabel} deadzone`} />
          </label>
          <button type="button" className="btn small" onClick={runDrift} disabled={driftActive}>
            Check drift
          </button>
        </div>
        {drift.phase === 'idle' && <p className="hint">Checks how far each stick reads from center when nobody touches it.</p>}
        {drift.phase === 'letGo' && (
          <p className="ctl-test-now">
            <Icon name="info" size={14} /> Let go of both sticks… {countdown}
          </p>
        )}
        {drift.phase === 'sampling' && (
          <p className="ctl-test-now">
            <Icon name="clock" size={14} /> Measuring. Keep your hands off the sticks.
          </p>
        )}
        {drift.phase === 'done' && drift.result && (
          <ul className="ctl-drift-list">
            {STICKS.map((s) => {
              const st = s === 'left_stick' ? drift.result!.left : drift.result!.right;
              const verdict = driftVerdict(st, deadzone);
              return (
                <li key={s} className={verdict.ok ? 'ok' : 'warn'}>
                  <span className={verdict.ok ? 'text-go' : 'text-warn'} aria-hidden="true">
                    <Icon name={verdict.ok ? 'check' : 'alert'} size={14} />
                  </span>
                  <span>
                    <span className="ctl-test-name">{STICK_NAMES[s]}: </span>
                    {verdict.text}
                    <span className="hint ctl-drift-nums">
                      {' '}
                      (largest {fmtValue(st.maxMag)}; average x {fmtValue(st.meanAbsX)}, y {fmtValue(st.meanAbsY)})
                    </span>
                    {verdict.suggested != null && (
                      <button type="button" className="btn small ghost" onClick={() => onDeadzone(verdict.suggested!)}>
                        Use {fmtValue(verdict.suggested)}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="ctl-test-sec" aria-labelledby={`${uid}-range`}>
        <div className="ctl-test-head">
          <h3 id={`${uid}-range`}>Range</h3>
        </div>
        <p className="hint">Roll each stick around its edge. Squeeze each trigger all the way, then let go.</p>
        <div className="ctl-range">
          <RangeRing best={range.left} label={STICK_NAMES.left_stick} />
          <RangeRing best={range.right} label={STICK_NAMES.right_stick} />
          {(['lt', 'rt'] as const).map((k) => (
            <div key={k} className="ctl-range-item">
              <span className={`ctl-range-trig ${range[k] === 'done' ? 'text-go' : ''}`} aria-hidden="true">
                <Icon name={range[k] === 'done' ? 'check' : 'arrowDown'} size={16} />
              </span>
              <div className="ctl-range-text">
                <span className="ctl-test-name">{controlName(family, k === 'lt' ? 'left_trigger' : 'right_trigger')}</span>
                <span className={range[k] === 'done' ? 'text-go' : 'hint'}>{TRIGGER_TEXT[range[k]]}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
});
