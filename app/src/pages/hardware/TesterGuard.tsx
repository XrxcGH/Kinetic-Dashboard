// The Device Tester's guard: its current limit, and the fault banner with Clear.
import { useEffect, useId, useRef, useState } from 'react';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { askConfirm } from '../../components/Modal';
import { Switch } from '../../components/Switch';
import { Icon } from '../../components/panelKit';
import { TESTER_LIMIT_AMPS_RANGE, useDiagSettings } from '../../lib/appSettings';
import { numberProblem, parseDecimal } from '../../lib/num';
import { NumberBox, refuseNumber } from '../../components/NumberBox';
import { requestSet } from './testerCommands';

/**
 * The tester's current limit: 0.1 to 15 A for this session, starting at the Settings value (diag.testerLimitAmps).
 * It is sent as hwSet currentLimit when the tester starts and on every change while it runs.  "Off" (currentLimit 0:
 * no current checks; brownout and hub checks stay) needs a confirmation that names the risk, and ends when the tester
 * stops.  Nothing is sent without a live connection, in competition mode, or to a robot library without the guard
 * (hello.features.diag).
 */
export function LimitControl({ active, canSend, supported }: { active: boolean; canSend: boolean; supported: boolean }) {
  const { testerLimitAmps } = useDiagSettings();
  const [amps, setAmps] = useState(testerLimitAmps);
  const [text, setText] = useState(String(testerLimitAmps));
  const [off, setOff] = useState(false);
  const id = useId();
  useEffect(() => {
    setAmps(testerLimitAmps);
    setText(String(testerLimitAmps));
  }, [testerLimitAmps]);
  useEffect(() => {
    if (!active) setOff(false);
  }, [active]);
  const value = off ? 0 : amps;
  const sent = useRef<number | null>(null);
  useEffect(() => {
    if (!active || !canSend || !supported) {
      sent.current = null;
      return;
    }
    if (sent.current === value) return;
    sent.current = value;
    // The robot reports INIT a moment before the tester OpMode takes device commands, so a refusal right at the start
    // is tried again (twice, 500 ms apart) before it shows as an error.
    let cancelled = false;
    let retry: number | undefined;
    const attempt = (left: number) => {
      void requestSet('Current limit', 'currentLimit', value, left > 0).then((ok) => {
        if (ok || cancelled) return;
        if (left > 0) retry = window.setTimeout(() => attempt(left - 1), 500);
        else if (sent.current === value) sent.current = null;
      });
    };
    attempt(2);
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [active, canSend, supported, value]);
  const { min, max } = TESTER_LIMIT_AMPS_RANGE;
  const commit = () => {
    const n = parseDecimal(text);
    if (!Number.isFinite(n)) {
      if (text.trim()) refuseNumber(numberProblem(text));
      setText(String(amps));
      return;
    }
    const v = Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
    setText(String(v));
    setAmps(v);
  };
  const setChecks = async (on: boolean) => {
    if (on) return setOff(false);
    const ok = await askConfirm({
      title: 'Turn off the current limit?',
      message:
        'The tester will not stop a stalled or jammed motor. A stalled motor keeps pulling high current while it runs: it can overheat, burn out, or break the mechanism. Brownout and hub checks stay on, and the limit turns back on when the tester stops.',
      okLabel: 'Turn off the limit',
      danger: true,
    });
    if (ok) setOff(true);
  };
  return (
    <div className="sp-limit">
      <div className="sp-limit-row">
        <label className="sp-limit-label" htmlFor={off ? undefined : id}>
          Current limit
        </label>
        {off ? (
          <span className="badge err">✕ Off</span>
        ) : (
          <span className="sp-limit-field">
            <NumberBox
              id={id}
              className="input mono sp-limit-input"
              min={min}
              max={max}
              text={text}
              aria-describedby={`${id}-hint`}
              onText={setText}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                // Esc restores the field and, as everywhere on the card while the tester runs, still stops everything
                else if (e.key === 'Escape') setText(String(amps));
              }}
            />
            <span className="sp-limit-unit" aria-hidden="true">
              A
            </span>
          </span>
        )}
        <Switch
          checked={!off}
          onChange={(v) => void setChecks(v)}
          label="Current checks"
          disabled={!off && !(active && canSend && supported)}
          title={off || (active && canSend && supported) ? undefined : 'Current checks can be turned off only while the tester runs'}
        />
        <span className="hint sp-limit-hint" id={`${id}-hint`}>
          Stops a motor that stays above the limit for 0.3 s. {min} to {max} A; the starting value is in Settings &gt; Network &gt; Robot health.
        </span>
      </div>
      {!off && amps < 2 && (
        <div className="sp-warn">
          <span aria-hidden>▲</span>
          <span>Only for checking the guard on a free-spinning motor.</span>
        </div>
      )}
      {off && (
        <div className="sp-warn err">
          <span aria-hidden>▲</span>
          <span>Current checks are off until the tester stops: a stalled motor keeps pulling current while it runs.</span>
        </div>
      )}
      {!supported && <div className="sp-note">The robot's Kinetic library has no current limit or fault guard. Update the robot code with the current Kinetic robot library.</div>}
    </div>
  );
}

/** The guard's latched trip (Tester/Fault) with Clear (hwSet clearFault, which also re-enables a disabled motor). */
export function FaultBanner({ id, message, canSend }: { id: string; message: string; canSend: boolean }) {
  const quiet = useNotResponding();
  const [clearing, setClearing] = useState(false);
  const clear = async () => {
    setClearing(true);
    try {
      await requestSet('Clear', 'clearFault');
    } finally {
      setClearing(false);
    }
  };
  return (
    <div className="sp-banner err sp-tester-fault" role="alert">
      <span className="sp-tester-fault-text" id={id}>
        <b>Fault:</b> {message}
      </span>
      <button type="button" className={`btn small ${clearing ? 'busy' : ''}`} onClick={() => void clear()} disabled={!canSend || quiet || clearing} title={quiet ? OFF_NOT_RESPONDING : undefined} aria-describedby={id}>
        <Icon name="check" size={14} /> Clear
      </button>
    </div>
  );
}
