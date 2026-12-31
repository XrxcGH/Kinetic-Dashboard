// Mechanisms wizard, step 4 (NUDGE and CHECKS): confirm every
// direction before any tuning.  First the run mode the team's code left on each motor, then a NUDGE (each motor alone,
// then all together; gravity types nudge upward only from the lower stop) with a direction question; the student's eyes
// and the encoder must agree.  A disagreement shows both and needs a new nudge; directions are never flipped silently
// (Reverse is a button the student presses).  Last, the CHECKS suite with a fix for every problem.  Servo positions:
// the student moves the servo and says which way it went, and the Servo check reads the range.
import { useEffect, useId, useState } from 'react';
import { Icon } from '../../components/icons';
import { listText } from '../../lib/text';
import { MECHANISM_TYPE_LABELS, isPositionType, type KineticMechanism, type MechanismType } from '../../mechanisms/types';
import {
  CHECK_LABELS,
  NUDGE_POWER_CAP,
  TEST_POWER_CAP,
  directionVerdict,
  readChecks,
  readNudge,
  reverseMotors,
  reversedAlone,
  testParams,
  type CheckLine,
  type DirectionAnswer,
  type NudgeReading,
} from '../../mechanisms/mechanismStore';
import { Issues } from './DevicesStep';
import { TestCard, Verdict, cardKey, clearCardRun, useCardRun, useOpenDefault, type MechStepProps } from './TestCard';
import { useRunSettings } from '../../tuning/runSettings';
import { useCodeDirections } from './useCodeDirections';

const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const nowIso = () => new Date().toISOString();

/** The direction question per type. */
export function directionQuestion(type: MechanismType): { q: string; right: string; wrong: string } {
  switch (type) {
    case 'lift':
      return { q: 'Did the lift move up?', right: 'Yes, it moved up', wrong: 'No, it moved down' };
    case 'arm':
      return { q: 'Did the arm swing up?', right: 'Yes, it swung up', wrong: 'No, it swung down' };
    case 'turret':
      return { q: 'Did the turret turn toward the far end you marked?', right: 'Yes, toward the far end', wrong: 'No, toward zero' };
    case 'flywheel':
      return { q: 'Did the wheel spin the way a game piece leaves?', right: 'Yes, the launch way', wrong: 'No, backward' };
    default:
      return { q: 'Did it turn the way it should (for an intake: pulling game pieces in)?', right: 'Yes, the right way', wrong: 'No, backward' };
  }
}

/** How long the checks take and how to stop them (one click starts them; "Require holding the button" keeps the hold). */
export function checksDuration(requireHold: boolean): string {
  return requireHold ? 'About 20 to 40 seconds. Keep holding; letting go stops it.' : 'About 20 to 40 seconds.';
}

/** A signature of the devices: a nudge answer belongs to the devices it was given for. */
const devicesSig = (k: Pick<KineticMechanism, 'motors'>) => k.motors.map((m) => `${m.name}:${m.direction}:${m.encoder ? 'e' : ''}${m.follower ? 'f' : ''}`).join(',');

export function CheckStep(p: MechStepProps) {
  if (p.kinetic.type === 'servo') return <ServoCheck {...p} />;
  return <MotorCheck {...p} />;
}

function MotorCheck({ name, kinetic: k, session, issues, onBlocks, dispatch, footer }: MechStepProps) {
  const id = useId();
  const keys = { mode: cardKey(name, 'runMode'), nudge: cardKey(name, 'nudge'), checks: cardKey(name, 'checks') };
  const modeRun = useCardRun(keys.mode);
  const nudgeRun = useCardRun(keys.nudge);
  const checksRun = useCardRun(keys.checks);
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const position = isPositionType(k.type);
  const gravity = k.gains.gravity !== 'NONE' && (k.type === 'lift' || k.type === 'arm');
  const far = k.type === 'turret' ? 'far end' : 'top';
  const needsCalibration = position && !k.calibration ? `Calibrate first: the nudge measures "up" from the zero and ${far} marks.` : null;
  const noMotors = k.motors.length ? null : 'Add the motors in Devices first.';
  const sig = devicesSig(k);
  const [answer, setAnswer] = useState<{ sig: string; a: DirectionAnswer } | null>(null);
  const shown = answer && answer.sig === sig ? answer.a : null;
  const nudgeAll = nudgeRun?.values ? readNudge(nudgeRun.values) : null;
  // a nudge answers for the devices it ran with (a later change in Devices needs a new nudge)
  const nudgeForThese = !!nudgeRun && devicesSig({ motors: (nudgeRun.params?.motors as KineticMechanism['motors']) ?? [] }) === sig;
  const nudge = nudgeForThese ? nudgeAll : null;
  const verdict = nudge && shown ? directionVerdict(nudge.direction, shown) : null;
  const dq = directionQuestion(k.type);
  const checks = checksRun?.values ? readChecks(checksRun.values) : null;
  const { requireHold } = useRunSettings();
  const directions = useCodeDirections(name, k);

  // The first card to do opens when the step opens; a finished run keeps its card open so its result stays in view.
  const [first] = useState(() => (!modeRun ? keys.mode : !session.directionsConfirmed ? keys.nudge : keys.checks));
  useOpenDefault([first]);

  // The student and the encoder agree: the directions are confirmed for this session (no flip, nothing written).
  useEffect(() => {
    if (verdict === 'confirmed' && !session.directionsConfirmed) dispatch({ type: 'confirmDirections', name });
  }, [verdict, session.directionsConfirmed, dispatch, name]);

  // CHECKS with no failure after the directions were confirmed marks the mechanism checked.
  const checksOk = !!checks && checks.failed === 0 && checks.lines.length > 0;
  useEffect(() => {
    if (checksOk && session.directionsConfirmed && !k.checkedAt) dispatch({ type: 'markChecked', name, at: nowIso() });
  }, [checksOk, session.directionsConfirmed, k.checkedAt, dispatch, name]);

  const reverse = (names?: string[]) => {
    dispatch({ type: 'edit', name, at: nowIso(), patch: { motors: reverseMotors(k.motors, names) } });
    clearCardRun(keys.nudge);
    setAnswer(null);
  };

  const followersBack = nudge ? reversedAlone(nudge) : [];

  return (
    <div className="mx-step-body" data-mech-body="check">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Check</h2>
        <p className="mx-body-hint">
          Confirm every direction before tuning: Kinetic reports the run mode your code left, nudges each motor alone and then together, and asks what you saw.
        </p>
      </div>

      {k.checkedAt && directions.warning ? (
        // passed, but not safe to start yet: this takes the place of the "Checked" line
        <p className="mx-callout mx-callout-warn" role="status" data-mech-direction-warning>
          <Icon name="alert" size={16} />
          <span>{directions.warning}</span>
        </p>
      ) : (
        k.checkedAt &&
        session.directionsConfirmed &&
        directions.code && (
          <p className="mx-callout mx-callout-ok" role="status">
            <Icon name="check" size={16} />
            <span>Checked: the directions are confirmed and the checks passed.</span>
          </p>
        )
      )}

      <TestCard
        cardKey={keys.mode}
        id="runMode"
        title="1. Run mode"
        summary="The run mode your code left on each motor. Kinetic's gains need RUN_WITHOUT_ENCODER."
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered
        what="Nothing moves: Kinetic only reads each motor's mode."
        howFar="It does not move."
        cap={TEST_POWER_CAP}
        capText="None: no motor is driven"
        onBlocks={onBlocks}
        startLabel="Read the modes"
        blockedReason={noMotors}
        params={() => testParams(name, k, { checks: ['runMode'] })}
        setup={<p className="mx-note"><span>Run your own OpMode once first if you want to see the mode it leaves; then INIT Kinetic Mechanism Tuning.</span></p>}
        result={(run) => <CheckList lines={readChecks(run.values).lines} />}
        done={!!modeRun?.ok}
      />

      <TestCard
        cardKey={keys.nudge}
        id="nudge"
        title="2. Nudge"
        summary={`Each motor alone, then together, until the encoder moves a little.${gravity ? ' Upward only.' : ''}`}
        test="NUDGE"
        mechanism={name}
        kinetic={k}
        powered
        what={k.motors.length > 1 ? `${listText(k.motors.map((m) => m.name))}: each alone, then all together.` : `${k.motors[0]?.name ?? 'The motor'}.`}
        howFar={position ? 'A few ticks: at most 5% of the travel.' : 'A fraction of a turn.'}
        cap={NUDGE_POWER_CAP}
        onBlocks={onBlocks}
        startLabel="Nudge"
        blockedReason={noMotors ?? needsCalibration}
        params={() => testParams(name, k, { sequence: 'both', direction: 1 }, NUDGE_POWER_CAP)}
        setup={
          <p className="mx-note">
            <span>
              {gravity
                ? `Rest the ${label} on its ${k.type === 'arm' ? 'lower' : 'bottom'} stop. Kinetic records half a second of drift, then pushes it up a little with each motor.`
                : `Make sure the ${label} is free to move a little each way.`}{' '}
              Watch which way it moves.
            </span>
          </p>
        }
        result={(run) => {
          const r = readNudge(run.values);
          return r ? <NudgeTable reading={r} /> : null;
        }}
        done={session.directionsConfirmed}
      />

      {nudge && (
        <section className="mx-card" aria-labelledby={`${id}-dir`} data-mech-direction>
          <h3 id={`${id}-dir`} className="mx-card-title">
            Which way did it move?
          </h3>
          {!nudge.encoderAlive ? (
            <ul className="mx-verdicts">
              <Verdict level="fail">
                The encoder did not move at power {NUDGE_POWER_CAP}. Check the encoder cable, and that the motor marked Encoder in Devices is the one plugged in.
                If the {label} pushed into a stop, a motor may be reversed: look, then nudge again.
              </Verdict>
            </ul>
          ) : (
            <>
              <fieldset className="mx-inline-choice">
                <legend>{dq.q}</legend>
                {(['right', 'wrong', 'still'] as const).map((a) => (
                  <label key={a} className="mx-check">
                    <input type="radio" name={`${id}-answer`} checked={shown === a} onChange={() => setAnswer({ sig, a })} data-mech-answer={a} />
                    <span>{a === 'right' ? dq.right : a === 'wrong' ? dq.wrong : 'I did not see it move'}</span>
                  </label>
                ))}
              </fieldset>
              {/* always mounted, so a new verdict is announced */}
              <ul className="mx-verdicts" aria-live="polite">
                {verdict === 'confirmed' && <Verdict level="ok">You and the encoder agree: positive power moves the {label} the right way. The directions are confirmed.</Verdict>}
                {verdict === 'reverse' && (
                  <Verdict level="warn">
                    You and the encoder agree it moved the wrong way: every motor&rsquo;s direction is backward. Reverse them, then nudge again.
                    <span className="mx-actions">
                      <button type="button" className="btn small" onClick={() => reverse()} data-mech-reverse-all>
                        Reverse every motor
                      </button>
                    </span>
                  </Verdict>
                )}
                {verdict === 'disagree' && (
                  <Verdict level="fail">
                    You and the encoder disagree. The encoder says it moved {nudge.direction === 'up' ? 'the right way' : nudge.direction === 'reversed' ? 'the wrong way' : 'nowhere'};
                    you saw {shown === 'right' ? 'the right way' : shown === 'wrong' ? 'the wrong way' : 'no movement'}.{' '}
                    {position
                      ? `The sweep in Calibrate decides which way the encoder counts: check that the zero and ${far} marks are at the right ends, or calibrate again.`
                      : 'Check that the motor marked Encoder in Devices is the one whose encoder is plugged in.'}{' '}
                    Then nudge again and watch closely.
                  </Verdict>
                )}
                {verdict === 'noMove' && <Verdict level="fail">Nothing moved. Check the wiring and nudge again.</Verdict>}
              </ul>
              {followersBack.length > 0 && (
                <ul className="mx-verdicts">
                  <Verdict level="warn">
                    {followersBack.join(' and ')} alone moved it the other way from the motors together: {followersBack.length > 1 ? 'they fight' : 'it fights'} the
                    others. Reverse {followersBack.length > 1 ? 'them' : 'it'}, then nudge again.
                    <span className="mx-actions">
                      <button type="button" className="btn small" onClick={() => reverse(followersBack)} data-mech-reverse-some>
                        Reverse {followersBack.join(' and ')}
                      </button>
                    </span>
                  </Verdict>
                </ul>
              )}
              {nudge.diverged && (
                <ul className="mx-verdicts">
                  <Verdict level="fail">The paired encoders disagreed by more than 5% of the move. Check for a slipping belt or a loose set screw.</Verdict>
                </ul>
              )}
            </>
          )}
        </section>
      )}

      <TestCard
        cardKey={keys.checks}
        id="checks"
        title="3. Checks"
        summary={
          k.type === 'flywheel'
            ? 'The self-test suite: run mode, encoder, directions, followers, stall, zero-power FLOAT, and counted versus fed.'
            : k.type === 'roller'
              ? 'The self-test suite: run mode, encoder, directions, followers, and stall.'
              : 'The self-test suite: run mode, encoder, directions, followers, soft limits, stall, and homing.'
        }
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered
        what={`The ${label}, a little each way${position ? ', and slowly toward each soft limit' : ', briefly at low power'}.`}
        howFar={position ? 'Up to each soft limit, slowly; it stops inside them.' : 'About a second of spinning.'}
        cap={TEST_POWER_CAP}
        onBlocks={onBlocks}
        startLabel="Run the checks"
        blockedReason={noMotors ?? needsCalibration ?? (session.directionsConfirmed ? null : 'Confirm the directions with the nudge first.')}
        params={() => testParams(name, k)}
        setup={<p className="mx-note"><span>{checksDuration(requireHold)}</span></p>}
        result={(run) => {
          const c = readChecks(run.values);
          return (
            <>
              <p className="mx-test-count">
                {c.passed} passed, {c.warnings} {c.warnings === 1 ? 'warning' : 'warnings'}, {c.failed} failed.
              </p>
              <CheckList lines={c.lines} />
            </>
          );
        }}
        done={!!k.checkedAt && !directions.warning}
      />

      <Issues list={issues.filter((i) => i.field === 'motors' && /Confirm motor directions/.test(i.message))} />
      <div className="mx-actions mx-actions-end">{footer}</div>
    </div>
  );
}

const LEVEL: Record<CheckLine['result'], 'ok' | 'warn' | 'fail' | 'skip'> = { pass: 'ok', warn: 'warn', fail: 'fail', skip: 'skip' };

/** CHECKS lines: icon and words, the check's name, and its message (which carries the fix). */
export function CheckList({ lines }: { lines: CheckLine[] }) {
  if (!lines.length) return null;
  return (
    <ul className="mx-verdicts" data-mech-checks>
      {lines.map((l) => (
        <Verdict key={l.id} level={LEVEL[l.result]}>
          <strong>{CHECK_LABELS[l.id] ?? l.id}:</strong> {l.message}
          {l.modes && (
            <span className="mx-modes-list">
              {Object.entries(l.modes).map(([m, mode]) => (
                <span key={m} className="mono">
                  {m}: {mode ?? 'unknown'}
                </span>
              ))}
            </span>
          )}
        </Verdict>
      ))}
    </ul>
  );
}

function NudgeTable({ reading }: { reading: NudgeReading }) {
  return (
    <div className="mx-table-wrap">
      <table className="mx-table">
        <caption className="mx-table-caption">Each run of the nudge</caption>
        <thead>
          <tr>
            <th scope="col">Motors</th>
            <th scope="col">Moved</th>
            <th scope="col">Starts moving at</th>
            <th scope="col">Encoder says</th>
          </tr>
        </thead>
        <tbody>
          {reading.runs.map((r, i) => (
            <tr key={i}>
              <th scope="row" className="mono">
                {r.motors.join(' + ') || '—'}
              </th>
              <td>{r.moved ? `Yes, ${fmt(r.upTicks, 4)} ticks` : 'No'}</td>
              <td className="mono">{r.breakawayPower == null ? '—' : `Power ${fmt(r.breakawayPower, 2)}`}</td>
              <td>{r.direction === 'up' ? 'Right way' : r.direction === 'reversed' ? 'Wrong way' : 'No move'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {reading.driftTicks != null && <p className="mx-note"><span>Drift at zero power before the nudge: {fmt(reading.driftTicks, 3)} ticks.</span></p>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ servo positions

function ServoCheck({ name, kinetic: k, session, onBlocks, dispatch, footer }: MechStepProps) {
  const id = useId();
  const key = cardKey(name, 'servoCheck');
  const run = useCardRun(key);
  useOpenDefault([key]);
  const confirm = () => {
    dispatch({ type: 'confirmDirections', name });
    dispatch({ type: 'markChecked', name, at: nowIso() });
  };
  return (
    <div className="mx-step-body" data-mech-body="check">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Check</h2>
        <p className="mx-body-hint">Move {k.servo || 'the servo'} with its slider on the Hardware page (Device Tester) and confirm which way it goes.</p>
      </div>
      <section className="mx-card" aria-labelledby={`${id}-dir`}>
        <h3 id={`${id}-dir`} className="mx-card-title">
          Direction
        </h3>
        <p className="mx-note">
          <span>When the position number goes up, the servo should move toward the position you will call the higher one (for example OPEN). If it goes the other way, swap the two names you give in Tune, or reverse the servo in your code.</span>
        </p>
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={confirm} disabled={session.directionsConfirmed && !!k.checkedAt} data-mech-servo-ok>
            <Icon name="check" size={14} /> {session.directionsConfirmed && k.checkedAt ? 'Confirmed' : 'It moves the way I expect'}
          </button>
        </div>
      </section>
      <TestCard
        cardKey={key}
        id="servoCheck"
        title="Servo check"
        summary="The robot checks the range you set in Calibrate."
        test="CHECKS"
        mechanism={name}
        kinetic={k}
        powered={false}
        what="Nothing moves."
        howFar="It does not move."
        cap={null}
        onBlocks={onBlocks}
        startLabel="Run the check"
        blockedReason={k.servo ? null : 'Pick the servo in Devices first.'}
        params={() => testParams(name, k, { checks: ['servo'] })}
        result={(r) => <CheckList lines={readChecks(r.values).lines} />}
        done={!!run?.ok}
      />
      <div className="mx-actions mx-actions-end">{footer}</div>
    </div>
  );
}
