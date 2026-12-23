// The Device Tester's encoder checks, which run on the robot: the sign check of one motor, and the paired-motor nudge.
import { useEffect, useId, useRef, useState } from 'react';
import {
  DEVICE_TESTER_CHECKS,
  SIGN_CHECK_RESULTS,
  TESTER_PAIR_RESULT_TOPIC,
  pairNudgeName,
  pairNudgeStatus,
  testerTopic,
  type PairNudgeStatus,
  type SignCheckResult,
} from '@shared/protocol';
import { useTopicValue } from '../../robot/store';
import { Icon } from '../../components/panelKit';
import { requestHw } from '../../components/ServoRangeFinder';

/** The sign check's power: the middle of the robot's range (DEVICE_TESTER_CHECKS), forward. */
const SIGN_POWER = Math.round(((DEVICE_TESTER_CHECKS.signMinPower + DEVICE_TESTER_CHECKS.signMaxPower) / 2) * 100) / 100;

/** A check result as a badge (a mark and a word, never color alone) and a sentence that says what to do. */
interface CheckText {
  kind: 'ok' | 'warn' | 'err';
  mark: string;
  word: string;
  text: string;
}

const SIGN_TEXT: Record<SignCheckResult, CheckText> = {
  ok: { kind: 'ok', mark: '✓', word: 'OK', text: 'Positive power made the encoder count up.' },
  reversed: {
    kind: 'warn',
    mark: '⇄',
    word: 'Reversed',
    text: 'Positive power made the encoder count down. Reverse the motor (or the encoder) in your code so forward counts up.',
  },
  'no encoder change': {
    kind: 'err',
    mark: '✕',
    word: 'No encoder change',
    text: 'The encoder did not count. Check the encoder cable and that it is in the same port number as the motor.',
  },
  'current with no motion': {
    kind: 'err',
    mark: '✕',
    word: 'Current, no motion',
    text: 'It pulled current but did not move: a jam, an end stop, or a brake. Free it before running it again.',
  },
};

const isSignResult = (t: string): t is SignCheckResult => (SIGN_CHECK_RESULTS as readonly string[]).includes(t);

/** How long a check may take before the card says no result came (the checks themselves run 0.3 s). */
const CHECK_WAIT_MS = 2500;

/**
 * Waits for a check's result topic: after the press the robot empties it while the check runs, then writes the result
 * (or leaves it empty when the check was interrupted or refused on the robot).  Busy until then, or for at most
 * CHECK_WAIT_MS; `timedOut` says no result came in time (until the next press or a new result).
 */
function useCheckRun(text: string): { busy: boolean; timedOut: boolean; start(): void; stop(): void } {
  const [phase, setPhase] = useState<'idle' | 'sent' | 'running'>('idle');
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (phase === 'sent' && !text) setPhase('running');
    else if (phase === 'running' && text) {
      window.clearTimeout(timer.current);
      setPhase('idle');
    }
  }, [phase, text]);
  // a result that arrives late replaces the message
  useEffect(() => {
    if (text) setTimedOut(false);
  }, [text]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    busy: phase !== 'idle',
    timedOut,
    start() {
      setPhase('sent');
      setTimedOut(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        setPhase('idle');
        setTimedOut(true);
      }, CHECK_WAIT_MS);
    },
    stop() {
      window.clearTimeout(timer.current);
      setPhase('idle');
    },
  };
}

function CheckResult({ busy, timedOut = false, result }: { busy: boolean; timedOut?: boolean; result: CheckText | null }) {
  return (
    <p className="sp-check-result" aria-live="polite">
      {busy ? (
        <span className="badge off">○ Checking…</span>
      ) : timedOut ? (
        <>
          <span className="badge warn">
            <span aria-hidden>▲</span> No result
          </span>
          <span className="sp-check-text">
            The robot sent no result within {CHECK_WAIT_MS / 1000} s. It refuses a check while another motor is running, and a stopped check reports
            nothing. Stop the other motors and try again.
          </span>
        </>
      ) : result ? (
        <>
          <span className={`badge ${result.kind}`}>
            <span aria-hidden>{result.mark}</span> {result.word}
          </span>
          <span className="sp-check-text">{result.text}</span>
        </>
      ) : (
        <span className="sp-check-text">Not checked yet.</span>
      )}
    </p>
  );
}

/**
 * Sign check: +SIGN_POWER for 0.3 s on the robot (hwSet signCheck), then Tester/<motor>/SignCheck says ok,
 * reversed, no encoder change, or current with no motion.  Only while nothing else moves (the robot refuses otherwise).
 */
export function SignCheck({ name, reason, describedBy }: { name: string; reason: string | null; describedBy?: string }) {
  const raw = useTopicValue(testerTopic(name, 'SignCheck'));
  const text = typeof raw === 'string' ? raw.trim() : '';
  const run = useCheckRun(text);
  const result = !run.busy && isSignResult(text) ? SIGN_TEXT[text] : null;
  const press = async () => {
    if (run.busy) return;
    run.start();
    if (!(await requestHw(name, 'signCheck', SIGN_POWER, `Sign check ${name}`))) run.stop();
  };
  return (
    <div className="sp-dev-sign">
      <button
        type="button"
        className={`btn small sp-sign ${run.busy ? 'busy' : ''}`}
        disabled={!!reason}
        aria-disabled={run.busy || undefined}
        aria-describedby={reason ? describedBy : undefined}
        aria-label={`Sign check ${name}: power +${SIGN_POWER.toFixed(2)} for ${DEVICE_TESTER_CHECKS.signMs / 1000} s`}
        title={reason ?? `Runs it forward at +${SIGN_POWER} power for ${DEVICE_TESTER_CHECKS.signMs / 1000} s and checks that the encoder counts up`}
        onClick={() => void press()}
      >
        <Icon name="check" size={14} /> Sign check
      </button>
      <CheckResult busy={run.busy} timedOut={run.timedOut} result={result} />
    </div>
  );
}

/** The pair nudge's quick powers (either sign, inside DEVICE_TESTER_CHECKS' pair range). */
const PAIR_POWERS = [-0.3, -0.2, -0.1, 0.1, 0.2, 0.3] as const;

const PAIR_TEXT: Record<PairNudgeStatus, Omit<CheckText, 'text'>> = {
  ok: { kind: 'ok', mark: '✓', word: 'Together' },
  diverged: { kind: 'err', mark: '✕', word: 'Diverged' },
  opposite: { kind: 'err', mark: '⇄', word: 'Opposite' },
  'no encoder change': { kind: 'err', mark: '✕', word: 'No encoder change' },
};

/**
 * Paired-motor nudge: two motors that drive one mechanism (a two-motor lift) run together for 0.3 s at a low
 * power (hwSet pairNudge, name = pairNudgeName(a, b)), and the robot stops them early when their encoders diverge.
 * The result (TESTER_PAIR_RESULT_TOPIC) says whether they moved together.  Same guards as the other checks.
 */
export function PairNudge({ motors, reason, describedBy }: { motors: string[]; reason: string | null; describedBy?: string }) {
  const id = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [power, setPower] = useState(0.2);
  const raw = useTopicValue(TESTER_PAIR_RESULT_TOPIC);
  const text = typeof raw === 'string' ? raw.trim() : '';
  const run = useCheckRun(text);
  const status = pairNudgeStatus(text);
  const at = text.indexOf(': ');
  const sentence = status && at >= 0 ? text.slice(at + 2) : '';
  const result: CheckText | null = !run.busy && status ? { ...PAIR_TEXT[status], text: sentence } : null;
  const chosen = picked.filter((n) => motors.includes(n));
  const why = reason ?? (chosen.length !== 2 ? 'Pick two motors first' : null);
  const toggle = (n: string, on: boolean) => setPicked((p) => (on ? [...p.filter((x) => x !== n), n].slice(-2) : p.filter((x) => x !== n)));
  const press = async () => {
    if (run.busy || chosen.length !== 2) return;
    run.start();
    if (!(await requestHw(pairNudgeName(chosen[0], chosen[1]), 'pairNudge', power, `Nudge ${chosen[0]} and ${chosen[1]}`))) run.stop();
  };
  const pct = (p: number) => `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}`;
  return (
    <div className="sp-pair" data-pair-nudge>
      <fieldset className="sp-pair-pick">
        <legend className="sp-pair-legend" id={`${id}-legend`}>
          Two motors that drive one mechanism
        </legend>
        <div className="sp-pair-motors">
          {motors.map((n) => (
            <label key={n} className="checkbox sp-pair-motor" title={n}>
              <input type="checkbox" checked={chosen.includes(n)} onChange={(e) => toggle(n, e.target.checked)} />
              <span className="mono sp-ellipsis">{n}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="sp-pair-run">
        <div className="sp-chiprow" role="group" aria-label="Pair nudge power">
          {PAIR_POWERS.map((p) => (
            <button type="button" key={p} className={`sp-quick ${power === p ? 'on' : ''}`} aria-pressed={power === p} onClick={() => setPower(p)} aria-label={`Nudge power ${pct(p)}`}>
              {pct(p)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`btn small sp-pair-go ${run.busy ? 'busy' : ''}`}
          disabled={!!why}
          aria-disabled={run.busy || undefined}
          aria-describedby={reason ? describedBy : undefined}
          title={why ?? `Runs both at ${pct(power)} power for ${DEVICE_TESTER_CHECKS.pairMs / 1000} s; stops early if they drift apart`}
          onClick={() => void press()}
        >
          <Icon name="play" size={14} /> Nudge both
        </button>
      </div>
      <p className="hint sp-pair-hint">
        {chosen.length === 2
          ? `${chosen[0]} and ${chosen[1]} run together for ${DEVICE_TESTER_CHECKS.pairMs / 1000} s at ${pct(power)} power and stop early if their encoders drift apart.`
          : 'Pick the two motors of a two-motor lift or arm. They run together briefly, and the check says whether they moved the same way and the same amount.'}
      </p>
      <CheckResult busy={run.busy} timedOut={run.timedOut} result={result} />
    </div>
  );
}
