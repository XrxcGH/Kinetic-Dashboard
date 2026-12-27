// The selected test's card on Run tests: what it does, how to run it, its own Start (one click; soloPlan.ts gives each
// test its start kind, budget, and limits), the Space card, expert settings under "More", the live graph while it runs,
// and the result of its last run.
//
// Road Runner 1.0's feedback step runs through the team's own drive (OrderStep.follower "rr1":
// DriveTeamFollowTests.TeamFeedback with the typed gains applied live); a manual step, should a profile have one, has the
// student type the gains from the library's own tuner.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { testSession } from '../../robot/testSession';
import type { TestSamples } from '../../robot/testSessionCore';
import { TestControls, type StartFn } from '../../tuning/TestControls';
import { REFUSE_HUB, REFUSE_PRACTICE, usesHoldPath, type RunEnd } from '../../tuning/runModel';
import { useRunBusy, useRunSettings } from '../../tuning/runSettings';
import { TEST_LABELS, type GatedStep } from '../../tuning/drive/order';
import { kineticFollower } from '../../tuning/drive/targetMap';
import { projectForRun } from './applyModel';
import { knownFromCode, useDevices, useTargets } from './driveData';
import { drivePage, useDrivePage } from './pageStore';
import { driveStartBlocked, hasSpaceAck, type DriveGate } from './pageState';
import { baseParams, hardwareCheck, laneDistanceFor, laneDistanceReason, localizerKnowns, setupProblem } from './setupModel';
import { SpaceCard, SpaceGlance } from './SpaceCard';
import { ffTurnBlocked, isFfTurnVariant, isFullPower, isPowered, requiredVariants, rrGainProblems, runCardParams, spaceArea, spaceText, TEST_INFO, variantsFor } from './testPlan';
import {
  displayCapS,
  hasWalkUpCap,
  initialVariant,
  isCapRefusal,
  movedFromSamples,
  pushedText,
  pushLaneIn,
  soloHow,
  soloInstruction,
  soloKind,
  soloOptions,
  soloWatch,
  tapePrefill,
  WALK_UP_CAP,
} from './soloPlan';
import { GainHistory } from './GainHistory';
import { feedbackFollower } from '../../tuning/drive/feedbackSearch';
import { useRobot } from '../../robot/store';
import { numOrUndef } from '../../lib/num';
import { STATE_ICON, STATE_WORD } from './stepStates';
import { onStartCapture, useCardChord } from './cardChord';
import { LivePanel } from './LivePanel';
import { ResultCard } from './ResultCard';
import { feedbackTargetsFor, GainInputs, initialGains, ManualFeedbackCard } from './FeedbackGains';

export function TestCard({
  step,
  gate,
  batteryV,
  testActive,
  next,
  onNext,
}: {
  step: GatedStep;
  gate: DriveGate;
  batteryV: number | undefined;
  testActive: boolean;
  next: GatedStep | null;
  onNext(): void;
}) {
  const test = step.test;
  const info = TEST_INFO[test];
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const devices = useDevices();
  const runSettings = useRunSettings();
  const runBusy = useRunBusy();
  // A countdown or a run view is open: nothing that changes the kind or the command may change.
  const locked = testActive || runBusy;
  const setup = state.setup;
  const profile = state.profile ?? 'measure';
  const drive = setup?.drive ?? 'mecanum';
  // The profile picks its own variants (Road Runner 1.0's FEEDBACK runs through its own drive, not the Kinetic follower).
  const variants = variantsFor(test, drive, profile);
  const [variant, setVariant] = useState(() => initialVariant(test, variants));
  // FF_CHECK's turn goes only to a library that runs it (hello.features.driveFfTurn)
  const ffTurn = isFfTurnVariant(test, variant);
  const ffTurnLibrary = useRobot((s) => s.hello?.features?.driveFfTurn === true);
  const [typedDistance, setDistance] = useState('');
  // Setup's clear floor answer sets the lane distance while the field is empty; a typed value still wins (SOLO §4.3).
  const laneIn = laneDistanceFor(test, variant, setup?.clearFloorIn);
  const distance = typedDistance.trim() === '' && typeof laneIn === 'number' ? String(laneIn) : typedDistance;
  const [powerCap, setPowerCap] = useState('');
  const [tape, setTape] = useState(() => tapePrefill(test));
  const [windowS, setWindowS] = useState('5');
  /** "Run without the 0.5 limit": the next laptop start only (never remembered, never a chord start). */
  const [withoutLimit, setWithoutLimit] = useState(false);
  const withoutLimitRef = useRef(false);
  withoutLimitRef.current = withoutLimit;
  const pendingFull = useRef(false);
  const [capRefusal, setCapRefusal] = useState<string | null>(null);
  const startRef = useRef<StartFn | null>(null);
  const feedbackTargets = useMemo(() => feedbackTargetsFor(profile, setup, targets), [profile, setup, targets]);
  const [gains, setGains] = useState<Record<string, string>>(() => initialGains(feedbackTargets, state.acceptedValues, state.codeValues, state.project?.projectJson ?? null));
  const id = useId();

  const typedGains = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(gains)) {
      const n = numOrUndef(v);
      if (n !== undefined) out[k] = n;
    }
    return out;
  }, [gains]);
  const known = useMemo(() => ({ ...knownFromCode(state.profile, targets, state.codeValues, state.project?.projectJson ?? null), ...state.canon }), [state.profile, targets, state.codeValues, state.project, state.canon]);

  const manual = step.state === 'manual';
  const startable = !!info && step.state !== 'later' && !manual && test !== 'VALIDATE';
  const kineticFeedback = test === 'FEEDBACK' && kineticFollower(profile);
  // Road Runner 1.0's FEEDBACK runs through the team's own drive (OrderStep.follower "rr1"; DriveTeamFollowTests.TeamFeedback).
  const teamFeedback = test === 'FEEDBACK' && step.follower === 'rr1';
  const gainInputs = kineticFeedback || teamFeedback;
  const gainProblems = useMemo(() => (teamFeedback ? rrGainProblems(drive, typedGains) : []), [teamFeedback, drive, typedGains]);

  // The start kind (soloPlan.ts) and the solo fields of the command: the budget, the walk-up limit, and stillS.
  const kind = soloKind(test, variant);
  const holdPath = usesHoldPath(kind, runSettings.requireHold);
  const walkCap = !runSettings.requireHold && hasWalkUpCap(test, variant);
  const solo = soloOptions({
    test,
    variant,
    requireHold: runSettings.requireHold,
    someoneAtLaptop: runSettings.someoneAtLaptop,
    typedCap: numOrUndef(powerCap),
    withoutLimit,
  });

  const spec = useMemo(() => {
    if (!startable || !setup) return null;
    const base = baseParams(setup, localizerKnowns(profile, setup, known));
    const accepted: Record<string, number | string | boolean> = {};
    for (const v of Object.values(state.acceptedValues)) accepted[v.key] = v.value;
    // The turn check also takes the project: the robot turns with its track width and wheelbase.
    const extra: Record<string, unknown> = kineticFeedback || ffTurn ? { project: projectForRun(state.project?.projectJson ?? null, targets, { ...accepted, ...typedGains }) } : {};
    const params = runCardParams({
      test,
      follower: step.follower,
      profile,
      drive,
      base,
      opts: { variant, distanceIn: numOrUndef(distance), powerCap: solo.powerCap, timeoutS: solo.timeoutS, stillS: solo.stillS },
      knowns: {
        'kS.V': known['kS.V'],
        'kV.Vin': known['kV.Vin'],
        'kA.Vin2': known['kA.Vin2'],
        'kAAngular.Vin2': known['kAAngular.Vin2'],
        headingBrakeA: state.canon.headingBrakeA,
        headingBrakeB: state.canon.headingBrakeB,
        headingKP: typeof state.acceptedValues['headingFeedback.kP']?.value === 'number' ? (state.acceptedValues['headingFeedback.kP'].value as number) : undefined,
      },
      typedGains,
      extra,
    });
    return { test, target: { kind: 'drive' as const, group: profile }, params };
  }, [startable, setup, known, state.acceptedValues, state.project, state.canon, kineticFeedback, ffTurn, targets, typedGains, test, variant, distance, profile, drive, step.follower, solo.timeoutS, solo.stillS, solo.powerCap]);

  const nameProblem = setup ? setupProblem(hardwareCheck(setup, devices)) : 'Finish Setup first.';
  const spaceOk = hasSpaceAck(state.acks, profile, test);
  // Click mode: the Start records the Space card's acknowledgment ("Space is clear: start"), so it is not a block here.
  // "Require holding the button" keeps the Space card's own button for every test, hand tests included.
  const ackOnStart = !holdPath && !runSettings.requireHold;
  const fullPower = isFullPower(test);
  const prereqOk = step.state === 'ready' || step.state === 'done';
  const gateReason = driveStartBlocked({
    gate,
    batteryV,
    prerequisitesMet: prereqOk,
    prerequisiteReason: step.message,
    spaceAcknowledged: ackOnStart || spaceOk,
    fullPowerConfirmed: state.acks.fullPower,
    fullPower,
  });
  const capMax = walkCap ? WALK_UP_CAP : 1;
  const fieldProblem =
    numOrUndef(powerCap) !== undefined && !((numOrUndef(powerCap) as number) > 0 && (numOrUndef(powerCap) as number) <= capMax)
      ? `The power cap must be above 0 and at most ${capMax}.`
      : numOrUndef(distance) !== undefined && !((numOrUndef(distance) as number) > 0)
        ? 'The clear floor ahead must be above 0.'
        : laneIn === null && !typedDistance.trim()
          ? laneDistanceReason(test, variant, setup?.clearFloorIn)
          : null;
  const turnReason = ffTurn ? ffTurnBlocked({ libraryHasTurn: ffTurnLibrary, kALinear: known['kA.Vin2'] }) : null;
  const blockedReason = gateReason ?? turnReason ?? nameProblem ?? fieldProblem;
  const powered = isPowered(test, variant);
  const label = TEST_LABELS[test];
  const lane = pushLaneIn(test);

  // Keep the card's test, variant, and analysis inputs with each run (the page's run recorder reads them).
  useEffect(() => {
    if (!spec) {
      drivePage.setArmed(null);
      return;
    }
    drivePage.setArmed({
      spec,
      holdToRun: powered,
      blockedReason,
      label,
      variant,
      inputs: { typedDistanceIn: numOrUndef(tape), typedGains: gainInputs ? typedGains : undefined },
    });
  }, [spec, powered, blockedReason, label, variant, tape, gainInputs, typedGains]);
  useEffect(() => () => drivePage.setArmed(null), []);

  useCardChord(test, startRef, () => (withoutLimitRef.current ? 'Start the run without the 0.5 limit from the laptop.' : null));

  // "Run without the 0.5 limit": once the card's command has the limit lifted, start it from the laptop.
  useEffect(() => {
    if (!withoutLimit || !pendingFull.current || solo.powerCap !== 1) return;
    pendingFull.current = false;
    const why = startRef.current ? startRef.current('laptop') : 'Nothing to start.';
    // Practice stop or the Driver Hub question opens first: its own Start runs this same start, so the choice stays
    // (every end clears it, and so does the question's Cancel).
    if (why && why !== REFUSE_PRACTICE && why !== REFUSE_HUB) setWithoutLimit(false);
  }, [withoutLimit, solo.powerCap, spec]);

  const noteCapRefusal = (message: string | null | undefined) => {
    if (walkCap && isCapRefusal(message)) setCapRefusal(message ?? null);
  };
  const onEnded = (end: RunEnd) => {
    setWithoutLimit(false);
    if (end === 'done') setCapRefusal(null);
    else {
      const st = testSession.getState();
      noteCapRefusal([st.fault?.message, st.stopReason, st.result?.message, st.message].find((m) => isCapRefusal(m)) ?? null);
    }
  };

  const runs = state.runs.filter((r) => r.test === test);
  const latest = [...runs].reverse().find((r) => r.variant === variant) ?? runs[runs.length - 1] ?? null;
  // Each new run of this test starts its "Pushed to (in)" from the lane again (a value typed for the last push is not
  // carried to the next one).
  const newestRun = runs[runs.length - 1]?.id ?? null;
  const seenRun = useRef(newestRun);
  useEffect(() => {
    if (newestRun === seenRun.current) return;
    seenRun.current = newestRun;
    setTape(tapePrefill(test));
  }, [newestRun, test]);
  const required = requiredVariants(test, profile, drive);
  const acceptedVariants = state.acceptedVariants[test] ?? [];
  const latestRefusal = latest && latest.variant === variant && isCapRefusal(latest.run.message) ? latest.run.message : null;
  const refusal = walkCap ? (capRefusal ?? latestRefusal) : null;
  const sp = spaceText(test, variant, numOrUndef(distance));
  const area = spaceArea(test, variant, numOrUndef(distance));

  return (
    <article className="dt-testcard" aria-labelledby={`${id}-t`} data-test-card={test}>
      <header className="dt-testcard-head">
        <h3 id={`${id}-t`} className="dt-card-title">
          {label}
        </h3>
        {/* "Ready" is already in the list beside the card; the other states say something the card does not. */}
        {step.state !== 'ready' && (
          <span className={`badge ${step.state === 'done' ? 'ok' : step.state === 'blocked' ? 'warn' : 'info'}`}>
            <LineIcon className="dt-ic" d={STATE_ICON[step.state]} size={12} />
            {STATE_WORD[step.state]}
          </span>
        )}
      </header>
      {info && <p className="dt-test-what">{info.what}</p>}
      {step.state === 'blocked' && step.message && (
        <p className="dt-inline-note dt-note-warn">
          <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
          {step.message}
        </p>
      )}
      {step.state === 'later' && <p className="dt-small-note">{step.message}</p>}
      {test === 'VALIDATE' && <p className="dt-small-note">The validation runs are on the Confirm step: apply your values first, then drive Line, Strafe, Square, and Turn and compare before and after.</p>}

      {manual && <ManualFeedbackCard step={step} targets={feedbackTargets} testActive={testActive} />}

      {startable && info && (
        <>
          <p className="dt-test-how">{soloHow(test, variant, { liveEdit: gainInputs, holdPath })}</p>
          {required.length > 0 && (
            <p className="dt-small-note">
              Run it both ways: {required.map((r) => `${r === 'left' ? 'left' : 'forward'} ${acceptedVariants.includes(r) ? '(accepted)' : '(not yet)'}`).join(' and ')}.
            </p>
          )}
          {variants.length > 1 && (
            <fieldset className="dt-variants" disabled={locked}>
              <legend className="dt-legend">How to run it</legend>
              {variants.map((v) => (
                <label key={v.id} className="dt-checkline">
                  <input type="radio" name={`${id}-v`} value={v.id} checked={variant === v.id} onChange={() => setVariant(v.id)} />
                  <span>{v.label}</span>
                </label>
              ))}
            </fieldset>
          )}
          {info.defaultDistanceIn != null && !ffTurn && (
            <div className="dt-form-grid">
              <label className="dt-field">
                <span>Clear floor ahead (in)</span>
                <input className="input small" inputMode="decimal" placeholder={typeof laneIn === 'number' ? `${laneIn} (fits your floor)` : `${info.defaultDistanceIn} (default)`} value={typedDistance} onChange={(e) => setDistance(e.target.value)} disabled={locked} />
              </label>
            </div>
          )}
          {fieldProblem && (
            <p className="dt-inline-note dt-note-warn" role="alert">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              {fieldProblem}
            </p>
          )}
          {gainInputs && <GainInputs targets={feedbackTargets} gains={gains} onChange={setGains} sendLive testActive={testActive} />}
          {gainProblems.map((g) => (
            <p key={g} className="dt-inline-note dt-note-warn" data-gain-problem>
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              {`${g} Kinetic leaves it out of the run, so your drive keeps its own.`}
            </p>
          ))}

          {/* The card's own Start: beside the instructions, sticky in a narrow window. */}
          <div
            className="dt-start"
            data-start-block
            onClickCapture={(e) => {
              onStartCapture(test)(e);
              // Cancel on the Driver Hub question drops a pending "Run without the 0.5 limit".
              const t = e.target as Element | null;
              if (withoutLimit && t && typeof t.closest === 'function' && t.closest('.tc-prompt-actions button:not(.go)')) setWithoutLimit(false);
            }}
          >
            <TestControls
              spec={spec}
              holdToRun={powered}
              kind={kind}
              blockedReason={blockedReason}
              escToStop={false}
              showFault={false}
              hideIdleStop
              title={label}
              budgetS={displayCapS(test, variant, runSettings.requireHold)}
              instruction={soloInstruction(test, variant)}
              keyNumber={lane != null ? (s) => pushKeyNumber(s, lane) : undefined}
              ack={ackOnStart && !spaceOk ? 'space' : null}
              onAck={() => drivePage.acknowledgeSpace(test)}
              liveEdit={gainInputs}
              startRef={startRef}
              onEnded={onEnded}
              onStartError={(e) => noteCapRefusal(e.message)}
              watch={kind === 'hand' ? null : soloWatch(test, known.inPerTick, setup?.localizer)}
              fullPower={fullPower || (walkCap && withoutLimit)}
              space={<SpaceGlance area={area} line={sp.lines[0]} />}
            />
            {refusal && (
              <div className="dt-cap-refusal" data-cap-refusal>
                <p className="dt-inline-note dt-note-warn">
                  <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
                  <span>{refusal}</span>
                </p>
                <button
                  type="button"
                  className="btn small warn"
                  data-without-limit
                  disabled={locked || !!blockedReason}
                  onClick={() => {
                    pendingFull.current = true;
                    setWithoutLimit(true);
                  }}
                >
                  <LineIcon className="dt-ic" d={LINE_ICONS.power} size={14} />
                  Run without the 0.5 limit
                </button>
              </div>
            )}
          </div>

          <SpaceCard
            test={test}
            variant={variant}
            distanceIn={numOrUndef(distance)}
            acknowledged={spaceOk}
            fullPower={fullPower}
            fullPowerConfirmed={state.acks.fullPower}
            onAcknowledge={() => drivePage.acknowledgeSpace(test)}
            onConfirmFullPower={() => drivePage.confirmFullPower()}
            ackOnStart={ackOnStart}
          />

          {/* Expert settings, out of the way. */}
          <details className="dt-more">
            <summary>More</summary>
            <div className="dt-form-grid">
              {powered && (
                <label className="dt-field">
                  <span>{walkCap ? 'Power cap (0 to 0.5)' : 'Power cap (0 to 1)'}</span>
                  <input className="input small" inputMode="decimal" placeholder={walkCap ? '0.5' : 'Test default'} value={powerCap} onChange={(e) => setPowerCap(e.target.value)} disabled={locked} />
                </label>
              )}
              <label className="dt-field">
                <span>Graph length (s)</span>
                <input className="input small" inputMode="decimal" value={windowS} onChange={(e) => setWindowS(e.target.value)} />
              </label>
            </div>
          </details>

          <LivePanel test={test} windowS={windowS} liveEdit={gainInputs} />
          {latest && (
            <ResultCard
              key={latest.id}
              record={latest}
              required={required}
              testActive={testActive}
              tape={tape}
              onTape={setTape}
              startBlocked={!!blockedReason || locked}
              onRunAgain={() => {
                useDrivePage.setState({ chordKey: test });
                startRef.current?.('laptop');
              }}
              next={next}
              onNext={onNext}
            />
          )}
          {/* The FEEDBACK gain history and the optional refine (FEEDBACK only) */}
          {test === 'FEEDBACK' && gainInputs && (
            <GainHistory
              follower={feedbackFollower(profile)}
              drive={drive}
              typedGains={typedGains}
              testActive={testActive}
              onRestore={(g) => setGains((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(g).map(([k, v]) => [k, String(v)])) }))}
            />
          )}
          {/* end of the FEEDBACK history */}
          {runs.length > 1 && (
            <p className="dt-small-note">
              {runs.length} runs of this test this session; the latest {variants.length > 1 ? 'of this variant ' : ''}is shown.
            </p>
          )}
        </>
      )}
    </article>
  );
}

/** The run view's key number for a push: "Pushed 41.8 in of 48". */
function pushKeyNumber(s: TestSamples, lane: number): string | null {
  const moved = movedFromSamples(s.columns, s.rows);
  return moved == null ? null : pushedText(moved, lane);
}
