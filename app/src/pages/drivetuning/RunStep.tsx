// Drive Tuning, step 2: Run tests (item 7 plan S11c; DRIVE-TUNING-SPEC §3.4 to §3.6, §5.5, §5.8; SOLO-TESTING-SPEC
// §4.1).  The tests in order, each locked one with a lock icon and the result it needs; the selected test's card with
// what it does, how to run it, its own Start (one click; soloPlan.ts gives each test its start kind, budget, and limits),
// the Space card, expert settings under "More", the live graph while it runs, and the result of its last run: a verdict
// line, each value with the previous value and the change, and the confidence, the estimator, the scatter, and the graph
// under "Details".  A good powered result is accepted by itself with Undo (click mode only; "Require holding the button"
// keeps the manual Accept); a hand or flagged result asks first.  "Next" selects the next test and never starts it.
// Road Runner 1.0's feedback step runs through the team's own drive (OrderStep.follower "rr1":
// DriveFollowTests.TeamFeedback with the typed gains applied live); a manual step, should a profile have one, has the
// student type the gains from the library's own tuner.
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type MutableRefObject } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { saveTextFile } from '../../lib/files';
import { errorText } from '../../lib/text';
import { testSession, useTestSession } from '../../robot/testSession';
import type { TestSamples } from '../../robot/testSessionCore';
import { ScatterFit } from '../../tuning/ScatterFit';
import { TestControls, type StartFn } from '../../tuning/TestControls';
import { REFUSE_HUB, REFUSE_PRACTICE, usesHoldPath, type RunEnd } from '../../tuning/runModel';
import { playCue } from '../../tuning/runCues';
import { getRunSettings, useRunBusy, useRunSettings } from '../../tuning/runSettings';
import { clearChordTarget, setChordTarget } from '../../tuning/useGamepadRemote';
import { gateSteps, TEST_LABELS, type GatedStep } from '../../tuning/drive/order';
import { kineticFollower, targetsFor, toTestValueTarget, type DriveTarget, type ProfileId } from '../../tuning/drive/targetMap';
import { analyzeRun, BRAKE_ROOM_HINT, catalogCheckText, fmtPct, fmtValue, samplesCsv, type TestAnalysis } from './analyze';
import { changeText, getProjectValue, projectForRun, targetKey, valueText } from './applyModel';
import { analyzeContext, knownFromCode, useDevices, useTargets } from './driveData';
import { lastSeconds, LiveGraph, sampleSeries } from './LiveGraph';
import { drivePage, useDrivePage, type RunRecord } from './pageStore';
import { DRIVE_TUNING_PAGE, driveStartBlocked, hasSpaceAck, type DriveGate } from './pageState';
import { baseParams, hardwareCheck, laneDistanceFor, laneDistanceReason, localizerKnowns, orderContextFor, profileTargets, setupProblem, type DriveSetup } from './setupModel';
import { SpaceCard, SpaceGlance } from './SpaceCard';
import { isFullPower, isPowered, requiredVariants, rrGainProblems, runCardParams, spaceArea, spaceText, TEST_INFO, variantsFor } from './testPlan';
import {
  AUTO_ACCEPT_FRESH_MS,
  AUTO_ACCEPT_SETTLE_MS,
  autoAccepts,
  BACK_TO_TAPE,
  displayCapS,
  endsAwayFromStart,
  hasWalkUpCap,
  initialVariant,
  isCapRefusal,
  isShortPush,
  movedFromSamples,
  pushedText,
  pushLaneIn,
  pushMovedIn,
  runFinished,
  shortPushText,
  soloHow,
  soloInstruction,
  soloKind,
  soloOptions,
  soloWatch,
  tapePrefill,
  usesTape,
  WALK_UP_CAP,
} from './soloPlan';
import { verdictFor } from './verdict';
// --- d2-ui (item 10 S41) ---
import { BRIDGE_PROFILE, BridgeOffer } from './BridgePanel';
// --- end d2-ui ---
// --- d2-rr2 (item 10 S42b) ---
import { ImportOffer } from './ImportPanel';
import { IMPORT_PROFILE } from './importModel';
// --- end d2-rr2 ---
// --- d2-refine (item 10 S47) ---
import { GainHistory } from './GainHistory';
import { feedbackFollower } from '../../tuning/drive/feedbackSearch';
// --- end d2-refine ---
// --- d3-ff (item 11 S44) ---
import { useRobot } from '../../robot/store';
import { ffTurnBlocked, isFfTurnVariant } from './testPlan';
import { useTeamTuner } from './teamTuner';
import { parseDecimal } from '../../lib/num';
// --- end d3-ff ---

const STATE_ICON: Record<GatedStep['state'], string> = {
  done: LINE_ICONS.check,
  ready: LINE_ICONS.play,
  blocked: LINE_ICONS.lock,
  manual: LINE_ICONS.pencil,
  later: LINE_ICONS.clock,
};
const STATE_WORD: Record<GatedStep['state'], string> = { done: 'Done', ready: 'Ready', blocked: 'Locked', manual: 'By hand', later: 'Later version' };

function useSteps(): GatedStep[] {
  const profile = useDrivePage((s) => s.profile);
  const setup = useDrivePage((s) => s.setup);
  const resultKeys = useDrivePage((s) => s.resultKeys);
  const doneTests = useDrivePage((s) => s.doneTests);
  const codeValues = useDrivePage((s) => s.codeValues);
  // The order context (orderContextFor) carries Pedro 2.x's sub-mode, so Predictive Braking replaces the PIDF loops when
  // detect (or the student) says so.
  return useMemo(
    () =>
      gateSteps({
        ...orderContextFor(profile, setup),
        results: resultKeys,
        done: doneTests,
        values: codeValues,
      }),
    [profile, setup, resultKeys, doneTests, codeValues],
  );
}

export function RunStep({ gate, batteryV, testActive }: { gate: DriveGate; batteryV: number | undefined; testActive: boolean }) {
  const steps = useSteps();
  const selectedTest = useDrivePage((s) => s.selectedTest);
  const listId = useId();
  const fallback = steps.find((st) => st.state === 'ready' || st.state === 'manual') ?? steps.find((st) => st.state !== 'done') ?? steps[0];
  const selected = steps.find((st) => st.test === selectedTest) ?? fallback;
  const requireHold = useRunSettings().requireHold;
  // The laptop tip is for the first run of the session only.
  const firstRun = useDrivePage((s) => s.runs.length === 0);
  // The next test to offer after a result: the first ready (or by-hand) test after this one.
  const at = selected ? steps.findIndex((st) => st.test === selected.test) : -1;
  const next = steps.slice(at + 1).find((st) => st.state === 'ready' || st.state === 'manual') ?? null;
  // --- d2-ui (item 10 S41): the Pedro AutoTune bridge is offered for Pedro Pathing 3 only ---
  const offerBridge = useDrivePage((s) => s.profile) === BRIDGE_PROFILE;
  // --- end d2-ui ---
  // --- d2-rr2 (item 10 S42b): the Road Runner import is offered for Road Runner 1.0 only ---
  const offerImport = useDrivePage((s) => s.profile) === IMPORT_PROFILE;
  // --- end d2-rr2 ---

  // Arrow keys move through the list (one tab stop).
  const onKeyDown = (e: React.KeyboardEvent<HTMLOListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-test]'));
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[(Math.max(0, at) + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
    next?.focus();
    e.preventDefault();
  };

  // In a narrow window the card is under the list: bring it up when a test is picked.
  const showCard = () =>
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>('[data-test-card]');
      if (card && card.getBoundingClientRect().top > window.innerHeight * 0.6) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });

  return (
    <div className="dt-step-body fade-in" data-step-body="run">
      <h2 className="dt-body-title">Run tests</h2>
      <p className="dt-body-hint">Run the tests in order.</p>
      {!requireHold && firstRun && (
        <p className="dt-inline-note dt-tip" data-solo-tip>
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          Turn the laptop screen toward the test area, and keep the Driver Hub in your hand.
        </p>
      )}
      {/* --- d2-ui (item 10 S41) --- */}
      {offerBridge && <BridgeOffer testActive={testActive} />}
      {/* --- end d2-ui --- */}
      {/* --- d2-rr2 (item 10 S42b) --- */}
      {offerImport && <ImportOffer testActive={testActive} />}
      {/* --- end d2-rr2 --- */}
      <div className="dt-run">
        <nav className="dt-testlist" aria-labelledby={`${listId}-t`}>
          <h3 id={`${listId}-t`} className="dt-sub-title">
            Tests in order
          </h3>
          <ol onKeyDown={onKeyDown}>
            {steps.map((st, i) => {
              const on = selected?.test === st.test;
              return (
                <li key={st.test}>
                  <button
                    type="button"
                    data-test={st.test}
                    className={`dt-test dt-test-${st.state} ${on ? 'dt-test-on' : ''}`}
                    aria-current={on ? 'step' : undefined}
                    tabIndex={on ? 0 : -1}
                    disabled={testActive && !on}
                    title={st.message ? `${TEST_LABELS[st.test]}: ${st.message}` : TEST_LABELS[st.test]}
                    onClick={() => {
                      // A pick at the laptop also makes it the gamepad chord target (SOLO-TESTING-SPEC §2.7).
                      useDrivePage.setState({ selectedTest: st.test, chordKey: st.test });
                      showCard();
                    }}
                  >
                    <span className="dt-test-num" aria-hidden>
                      {i + 1}
                    </span>
                    <span className="dt-test-text">
                      <span className="dt-test-label">
                        {TEST_LABELS[st.test]}
                        {st.optional ? <span className="dt-optional"> (optional)</span> : null}
                      </span>
                      <span className="dt-test-state">
                        <LineIcon className="dt-ic" d={STATE_ICON[st.state]} size={12} />
                        {STATE_WORD[st.state]}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        {selected && (
          <TestCard
            key={selected.test}
            step={selected}
            gate={gate}
            batteryV={batteryV}
            testActive={testActive}
            next={next}
            onNext={() => {
              // Next selects the test and never starts it; the chord waits for a pick at the laptop.
              if (next) useDrivePage.setState({ selectedTest: next.test, chordKey: null });
              showCard();
            }}
          />
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the test card

function numOrUndef(s: string): number | undefined {
  const n = parseDecimal(s);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * The gamepad chord target for a card (SOLO-TESTING-SPEC §2.7): while `key` is the test the person last picked or
 * started at the laptop (pageStore chordKey), LB+RB starts this card through the same path as its Start.  `refuse`
 * names a reason a chord may not start it now (shown as a toast; the card's own refusals show in its run view).
 */
export function useCardChord(key: string, startRef: MutableRefObject<StartFn | null>, refuse?: () => string | null): void {
  const chordKey = useDrivePage((s) => s.chordKey);
  const wrap = useRef<StartFn | null>(null);
  const refuseRef = useRef(refuse);
  refuseRef.current = refuse;
  wrap.current = (source, o) => {
    const why = source === 'gamepad' ? (refuseRef.current?.() ?? null) : null;
    if (why) {
      notify(why, 'warn');
      return why;
    }
    if (startRef.current) return startRef.current(source, o);
    // The person may be at the robot: say it out loud (the fault cue) as well as on screen.
    if (source === 'gamepad') {
      playCue('fault', getRunSettings());
      notify(CHORD_NOTHING_TO_START, 'warn');
    }
    return CHORD_NOTHING_TO_START;
  };
  useEffect(() => {
    if (chordKey !== key) return;
    setChordTarget({ pageId: DRIVE_TUNING_PAGE, key, startRef: wrap });
    return () => clearChordTarget(DRIVE_TUNING_PAGE);
  }, [chordKey, key]);
}

/** A chord aimed at a card with no Start (the Confirm step's runs live on Confirm; a later or manual test). */
export const CHORD_NOTHING_TO_START = 'Nothing to start here yet. Pick a test with a Start on the laptop.';

/** A click on a card's Start (or Run again) makes that card the chord target: the person started it at the laptop. */
export function onStartCapture(key: string) {
  return (e: ReactMouseEvent<HTMLElement>) => {
    const t = e.target as Element | null;
    if (t && typeof t.closest === 'function' && t.closest('.tc-start, [data-run-again], [data-without-limit]')) useDrivePage.setState({ chordKey: key });
  };
}

function TestCard({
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
  // A countdown or a run view is open: nothing that changes the kind or the command may change (§2.4).
  const locked = testActive || runBusy;
  const setup = state.setup;
  const profile = state.profile ?? 'measure';
  const drive = setup?.drive ?? 'mecanum';
  // The profile picks its own variants (Road Runner 1.0's FEEDBACK runs through its own drive, not the Kinetic follower).
  const variants = variantsFor(test, drive, profile);
  const [variant, setVariant] = useState(() => initialVariant(test, variants));
  // --- d3-ff (item 11 S44): FF_CHECK's turn goes only to a library that runs it (hello.features.driveFfTurn) ---
  const ffTurn = isFfTurnVariant(test, variant);
  const ffTurnLibrary = useRobot((s) => s.hello?.features?.driveFfTurn === true);
  // --- end d3-ff ---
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
  // Road Runner 1.0's FEEDBACK runs through the team's own drive (OrderStep.follower "rr1"; DriveFollowTests.TeamFeedback).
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
    // The turn check also takes the project: the robot turns with its track width and wheelbase (d3-ff).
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
  // "Require holding the button" keeps the Space card's own button for every test, hand tests included (§2.11).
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
  const turnReason = ffTurn ? ffTurnBlocked({ libraryHasTurn: ffTurnLibrary, kALinear: known['kA.Vin2'] }) : null; // d3-ff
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

          {/* The card's own Start (SOLO-TESTING-SPEC §4.1.1): beside the instructions, sticky in a narrow window. */}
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

          {/* Expert settings, out of the way (SOLO-TESTING-SPEC §4.1.5). */}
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
          {/* --- d2-refine (item 10 S47): the FEEDBACK gain history and the optional refine (FEEDBACK only) --- */}
          {test === 'FEEDBACK' && gainInputs && (
            <GainHistory
              follower={feedbackFollower(profile)}
              drive={drive}
              typedGains={typedGains}
              testActive={testActive}
              onRestore={(g) => setGains((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(g).map(([k, v]) => [k, String(v)])) }))}
            />
          )}
          {/* --- end d2-refine --- */}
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

// ------------------------------------------------------------------------------------------------ live graph

/**
 * The live graph while this card's test runs (the run view's "Show the graph" uncovers it); a finished run's graph is
 * under the result's Details.  It shows the last few seconds ("Graph length" under More).  A run whose gains are typed
 * live keeps the page usable, so it can pause the graph with its own button (never a key); during any other powered
 * run a click stops the robot, so there is no pause button to press by mistake.
 */
function LivePanel({ test, windowS, liveEdit }: { test: DriveTestKind; windowS: string; liveEdit: boolean }) {
  const running = useTestSession((s) => s.test === test && s.target?.kind === 'drive' && (s.phase === 'starting' || s.phase === 'running' || s.phase === 'stopping'));
  const version = useTestSession((s) => s.samplesVersion);
  const values = useTestSession((s) => s.values);
  const data = useMemo(() => {
    if (!running) return { x: [], series: [] };
    const smp = testSession.getSamples();
    return sampleSeries(smp.columns, smp.rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, version]);
  const [paused, setPaused] = useState<ReturnType<typeof sampleSeries> | null>(null);
  useEffect(() => {
    if (!running) setPaused(null);
  }, [running]);
  if (!running) return null;
  const win = numOrUndef(windowS);
  const live = lastSeconds(data, win !== undefined && win > 0 ? win : 5);
  const shown = paused ?? live;
  const readouts = Object.entries(values).slice(0, 6);
  return (
    <section className="dt-live" aria-label="Live graph">
      {readouts.length > 0 && (
        <dl className="dt-readouts">
          {readouts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="mono">{fmtValue(v, 4)}</dd>
            </div>
          ))}
        </dl>
      )}
      {liveEdit && (
        <div className="dt-graph-tools">
          <button type="button" className="btn small ghost" onClick={() => setPaused(paused ? null : live)}>
            <LineIcon className="dt-ic" d={paused ? LINE_ICONS.play : LINE_ICONS.pause} size={14} />
            {paused ? 'Resume graph' : 'Pause graph'}
          </button>
        </div>
      )}
      {shown.x.length > 1 ? (
        <LiveGraph x={shown.x} series={shown.series} leftLabel="Speed" rightLabel="Power" label={`${TEST_LABELS[test]} samples`} />
      ) : (
        <p className="dt-small-note">Waiting for samples from the robot.</p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ result card

function sameMask(a: readonly boolean[] | undefined, b: readonly boolean[] | undefined): boolean {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * A run's result: the verdict line, then MEASURED, BEFORE, and CHANGE; the fit details, the notes, the scatter, and the
 * graph under Details.  A finished, unflagged powered result is accepted by itself with Undo (D4); a flagged one asks
 * "Accept anyway"; a hand result is never accepted by itself and shows "Pushed to (in)" beside its Accept, so the tape
 * value is confirmed where it is used (§2.6).  A short push asks to push again.  After an accept, "Next" selects the
 * next test (it never starts it).
 */
/** A result that is accepted (or marked done) and has no Undo: the same plain line as the automatic accept. */
function AcceptedNote({ markedDone }: { markedDone: boolean }) {
  return (
    <span className="dt-accepted" data-accepted="manual">
      <span className="dt-inline-note">
        <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
        {markedDone ? 'Marked done.' : 'Accepted.'}
      </span>
    </span>
  );
}

function ResultCard({
  record,
  required,
  testActive,
  tape,
  onTape,
  startBlocked,
  onRunAgain,
  next,
  onNext,
}: {
  record: RunRecord;
  required: string[];
  testActive: boolean;
  tape: string;
  onTape(v: string): void;
  startBlocked: boolean;
  onRunAgain(): void;
  next: GatedStep | null;
  onNext(): void;
}) {
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const tapeId = useId();
  const [exclude, setExclude] = useState<boolean[] | undefined>(undefined);
  const tapeTest = usesTape(record.test, record.variant);
  const tapeIn = tapeTest ? numOrUndef(tape) : undefined;
  const tuner = useTeamTuner(); // d3-ff: the team's Pedro tuner copy picks the Foresight α values
  const ctx = useMemo(
    () =>
      analyzeContext(state, targets, record.params, {
        typedDistanceIn: tapeIn ?? record.inputs?.typedDistanceIn,
        typedGains: record.inputs?.typedGains,
        doneVariants: state.acceptedVariants[record.test],
        tuner,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.profile, state.setup, state.canon, state.codeValues, state.project, state.acceptedVariants, targets, record, tapeIn, tuner],
  );
  // The scatter comes from the first analysis, so its points stay the same while the student excludes some.
  const base = useMemo(() => analyzeRun(record.run, ctx), [record.run, ctx]);
  const a: TestAnalysis = useMemo(() => (exclude ? analyzeRun(record.run, ctx, exclude) : base), [record.run, ctx, exclude, base]);
  const accepted = a.values.length > 0 && a.values.every((v) => state.acceptedValues[v.key]?.value === v.value);
  const doneOnly = a.ok && a.values.length === 0;
  const markedDone = doneOnly && (state.acceptedVariants[a.test] ?? []).includes(record.variant);
  // The BRAKE room hint on a failed run, unless the refusal above already says it.
  const brakeFail = record.test === 'BRAKE' && !record.run.ok && !a.reason?.includes(BRAKE_ROOM_HINT);

  const kind = soloKind(record.test, record.variant);
  const liveEdit = record.inputs?.typedGains !== undefined;
  // A test whose normal end is the person's stop (Localization, Feedback, the hold loops) counts that stop as finished.
  const finished = runFinished(record.test, record.variant, record.run.ok, record.stopReason);
  const personEnd = finished && !!record.stopReason;
  const verdict = verdictFor(a, finished);
  // The verdict line already says the first warning when it is the reason for "Check it".
  const listedWarnings = a.warnings.filter((w) => verdict.text !== `Check it: ${w}`);
  const lane = pushLaneIn(record.test);
  const moved = lane != null ? pushMovedIn(record.run.values, record.run.columns, record.run.rows) : null;
  const shortPush = lane != null && moved != null && isShortPush(moved, lane);
  const cap = (record.params.limits as { powerCap?: unknown } | undefined)?.powerCap;
  const capped = hasWalkUpCap(record.test, record.variant) && typeof cap === 'number' && cap < 1;
  const handled = state.autoHandled.includes(record.id);
  const undoable = !!state.autoUndo[record.id] && (accepted || markedDone);
  // "Require holding the button" keeps today's manual Accept (no automatic accept with Undo).
  const holdMode = useRunSettings().requireHold;

  // The automatic accept (D4): decided once per run, after the result settles (late sample chunks), for a fresh run only.
  // The decision reads the latest analysis through a ref, so the page's other updates (the battery reading, the store)
  // never restart the settle timer; only a new or updated run does.
  const decide = useRef<() => void>(() => {});
  decide.current = () => {
    const yes = autoAccepts({ kind, liveEdit, ok: a.ok, flagged: verdict.flagged || shortPush, finished, holdMode }) && !accepted && !markedDone;
    if (yes) drivePage.autoAccept(record.id, a, record.variant, required, false);
    else drivePage.autoSkip(record.id);
  };
  useEffect(() => {
    if (handled || testActive) return;
    if (Date.now() - record.time > AUTO_ACCEPT_FRESH_MS) return;
    const t = setTimeout(() => decide.current(), AUTO_ACCEPT_SETTLE_MS);
    return () => clearTimeout(t);
  }, [handled, testActive, record.id, record.time, record.run]);

  const exportCsv = async () => {
    try {
      const when = new Date(record.time).toISOString().replace(/[:T]/g, '-').slice(0, 19);
      const name = `kinetic-${record.test.toLowerCase()}-${record.variant}-${when}.csv`;
      const path = await saveTextFile(name, samplesCsv(record.run.columns, record.run.rows), [{ name: 'CSV', extensions: ['csv'] }], 'text/csv');
      if (path) notify(path === 'download' ? `Saved ${name}.` : `Saved ${path}.`, 'ok', { timeoutMs: 2500 });
    } catch (e) {
      notify(`Could not save the CSV: ${errorText(e)}`, 'err');
    }
  };

  const previous = (key: string): unknown => {
    const t = targets.find((x) => targetKey(x) === key);
    if (state.acceptedValues[key] && !accepted) return state.acceptedValues[key].value;
    return t ? state.codeValues[t.id] : undefined;
  };

  const accept = () => {
    drivePage.accept(a, record.variant, required, testActive);
    drivePage.autoSkip(record.id);
    notify(a.values.length ? `Accepted ${a.values.length === 1 ? 'one value' : `${a.values.length} values`} from ${TEST_LABELS[a.test]}.` : `${TEST_LABELS[a.test]} marked done.`, 'ok', { timeoutMs: 2500 });
  };
  // The run's way of running, by its label, when the test has more than one.
  // d3-ff: FF_CHECK's label only where its profile offers the turn too (Kinetic), so other profiles show no variant name.
  const runVariants = record.test === 'FF_CHECK' ? variantsFor(record.test, state.setup?.drive ?? 'mecanum', state.profile ?? undefined) : (TEST_INFO[record.test]?.variants ?? []);
  const variantLabel = runVariants.length > 1 ? runVariants.find((v) => v.id === record.variant)?.label : undefined;
  const acceptLabel = doneOnly ? 'Mark done' : kind !== 'hand' && verdict.flagged ? 'Accept anyway' : 'Accept';
  const graph = useMemo(() => sampleSeries(record.run.columns, record.run.rows), [record.run]);

  return (
    <section className="dt-result fade-in" aria-label="Result" data-result-card={record.test}>
      <header className="dt-result-head">
        <LineIcon className="dt-ic" d={a.ok ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
        <h4 className="dt-result-title">{a.ok ? 'Result' : 'No result to accept'}</h4>
        <span className="dt-small-note">
          {variantLabel ? `${variantLabel}, ` : ''}
          {new Date(record.time).toLocaleTimeString()}
        </span>
      </header>
      {a.ok && (
        <p className={`dt-verdict dt-verdict-${verdict.tone === 'good' ? 'ok' : 'warn'}`} data-verdict={verdict.tone}>
          <LineIcon className="dt-ic" d={verdict.tone === 'good' ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
          <span>{verdict.text}</span>
        </p>
      )}
      {personEnd ? (
        <p className="dt-inline-note" data-stop-reason="person">
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          {record.stopReason}
        </p>
      ) : (
        (record.stopReason || !record.run.ok) && (
          <p className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={14} />
            Stop reason: {record.stopReason || record.run.message || 'The test did not finish.'}
          </p>
        )
      )}
      {!a.ok && a.reason && <p className="dt-small-note">{a.reason}</p>}
      {shortPush && moved != null && lane != null && (
        <p className="dt-inline-note dt-note-warn" data-short-push>
          <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
          {shortPushText(moved, lane)}
        </p>
      )}
      {brakeFail && (
        <p className="dt-inline-note dt-note-warn" data-brake-hint>
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          {BRAKE_ROOM_HINT}
        </p>
      )}
      {capped && (
        <p className="dt-inline-note" data-capped>
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          {`Measured with the power limited to ${cap}.`}
        </p>
      )}
      {a.values.length > 0 && (
        <div className="table-box dt-table-box">
          <table className="table dt-table dt-table-stack dt-table-4">
            <thead>
              <tr>
                <th scope="col">Value</th>
                <th scope="col">Measured</th>
                <th scope="col">Before</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {a.values.map((v) => {
                const prev = previous(v.key);
                return (
                  <tr key={v.key}>
                    <td>
                      <span className="dt-value-label">{v.label}</span>
                    </td>
                    <td className="mono" data-label="Measured">
                      {valueText(v.value)} <span className="dt-units">{v.units}</span>
                    </td>
                    <td className="mono" data-label="Before">{valueText(prev)}</td>
                    <td data-label="Change">{changeText(prev, v.value) || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {a.checks && a.checks.some((c) => !c.flag) && (
        <ul className="dt-checks" data-catalog-check>
          {a.checks
            .filter((c) => !c.flag)
            .map((c) => (
              <li key={c.label} className="dt-check dt-check-unknown">
                <LineIcon className="dt-ic" d={LINE_ICONS.info} size={16} />
                <span>{catalogCheckText(c)}</span>
              </li>
            ))}
        </ul>
      )}
      {listedWarnings.length > 0 && (
        <ul className="dt-checks">
          {listedWarnings.map((w) => (
            <li key={w} className="dt-check dt-check-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="dt-actions">
        {tapeTest && (
          <label className="dt-field dt-field-tape" htmlFor={tapeId}>
            <span>Pushed to (in)</span>
            <input id={tapeId} className="input small" inputMode="decimal" value={tape} onChange={(e) => onTape(e.target.value)} aria-describedby={`${tapeId}-h`} />
            <span id={`${tapeId}-h`} className="dt-field-hint">
              Change it if you stopped short of the tape.
            </span>
          </label>
        )}
        {shortPush ? (
          <>
            <button type="button" className="btn small primary" data-run-again disabled={startBlocked} onClick={onRunAgain}>
              <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
              Run again
            </button>
            {/* The localizer may read short before this push calibrates it: the tape value above decides. */}
            {a.ok &&
              (accepted || markedDone ? (
                <AcceptedNote markedDone={markedDone} />
              ) : (
                <button type="button" className="btn small" disabled={testActive} data-accept onClick={accept}>
                  <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
                  Accept anyway
                </button>
              ))}
          </>
        ) : (
          a.ok &&
          (undoable ? (
            <span className="dt-accepted" data-accepted="auto">
              <span className="dt-inline-note">
                <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
                Accepted.
              </span>
              <button type="button" className="btn small ghost" data-undo-accept onClick={() => drivePage.undoAutoAccept(record.id, a, testActive)} disabled={testActive}>
                <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
                Undo
              </button>
            </span>
          ) : accepted || markedDone ? (
            <AcceptedNote markedDone={markedDone} />
          ) : (
            <button type="button" className="btn small primary" disabled={testActive} data-accept onClick={accept}>
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              {acceptLabel}
            </button>
          ))
        )}
        <button type="button" className="btn small ghost" onClick={() => void exportCsv()} disabled={!record.run.rows.length}>
          <LineIcon className="dt-ic" d={LINE_ICONS.download} size={14} />
          Export CSV
        </button>
      </div>
      {(accepted || markedDone) && next && (
        <div className="dt-next fade-in" data-next-test={next.test}>
          {endsAwayFromStart(record.test, record.variant) && (
            <p className="dt-inline-note">
              <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
              {BACK_TO_TAPE}
            </p>
          )}
          <button type="button" className="btn small primary" onClick={onNext} disabled={testActive}>
            <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
            Next: {TEST_LABELS[next.test]}
          </button>
        </div>
      )}
      {(a.values.length > 0 || a.notes.length > 0 || !!base.scatter || graph.x.length > 1) && (
        <details className="dt-details">
          <summary>Details</summary>
          {a.values.length > 0 && (
            <ul className="dt-detail-list">
              {a.values.map((v) => {
                const conf = [v.r2 != null ? `R² ${v.r2.toFixed(3)}` : '', v.spread != null ? `${v.r2 != null ? 'spread' : 'Spread'} ${fmtPct(v.spread)}` : '', v.n != null ? `n ${v.n}` : ''].filter(Boolean).join(', ');
                return (
                  <li key={v.key}>
                    <span className="dt-value-label">{v.label}</span>
                    {conf && <span className="mono">{conf}</span>}
                    <span className="dt-estimator">{v.suggestion ? `${v.estimator} (suggestion)` : v.estimator}</span>
                    {v.inches && <span className="dt-estimator">{v.inches}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {a.notes.length > 0 && (
            <ul className="dt-checks">
              {a.notes.map((n) => (
                <li key={n} className="dt-check dt-check-unknown">
                  <LineIcon className="dt-ic" d={LINE_ICONS.info} size={16} />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          )}
          {base.scatter && (
            <div className="dt-scatter">
              <ScatterFit
                x={base.scatter.x}
                y={base.scatter.y}
                xLabel={base.scatter.xLabel}
                yLabel={base.scatter.yLabel}
                model={base.scatter.model}
                slopeLabel={base.scatter.slopeLabel}
                interceptLabel={base.scatter.interceptLabel}
                onFit={(_fit, mask) => {
                  if (!sameMask(mask, exclude)) setExclude(mask.slice());
                }}
              />
            </div>
          )}
          {graph.x.length > 1 && <LiveGraph x={graph.x} series={graph.series} leftLabel="Speed" rightLabel="Power" label={`${TEST_LABELS[record.test]} samples`} />}
        </details>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ feedback gains

/** The gains FEEDBACK sets: the profile's targets measured by FEEDBACK (unresolved ones too, to show their names). */
function feedbackTargetsFor(profile: ProfileId, setup: DriveSetup | null, resolved: readonly DriveTarget[]): DriveTarget[] {
  const fromResolved = resolved.filter((t) => t.measuredBy?.includes('FEEDBACK'));
  if (fromResolved.length) return fromResolved;
  const list = profileTargets(profile, setup);
  return list.length ? targetsFor(list, { drive: setup?.drive, localizer: setup?.localizer ?? undefined }).filter((t) => t.measuredBy?.includes('FEEDBACK')) : [];
}

function initialGains(targets: readonly DriveTarget[], accepted: Record<string, { value: unknown }>, codeValues: Record<string, unknown>, projectJson: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of targets) {
    const key = targetKey(t);
    const v = accepted[key]?.value ?? codeValues[t.id] ?? (t.shape === 'projectJson' ? getProjectValue(projectJson, t.classChain, t.member) : undefined);
    out[key] = typeof v === 'number' ? String(v) : '';
  }
  return out;
}

function GainInputs({
  targets,
  gains,
  onChange,
  sendLive,
  testActive,
}: {
  targets: readonly DriveTarget[];
  gains: Record<string, string>;
  onChange(g: Record<string, string>): void;
  sendLive?: boolean;
  testActive: boolean;
}) {
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    let n = 0;
    try {
      for (const t of targets) {
        const v = numOrUndef(gains[targetKey(t)] ?? '');
        const target = toTestValueTarget(t);
        if (v === undefined || !target) continue;
        await testSession.apply(target, v, 'drive');
        n++;
      }
      notify(n ? `Sent ${n === 1 ? 'one gain' : `${n} gains`} to the robot.` : 'No gain here can change on the running robot.', n ? 'ok' : 'info', { timeoutMs: 2500 });
    } catch (e) {
      notify(`The robot refused a gain: ${errorText(e)}`, 'err');
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="dt-gains">
      <div className="dt-form-grid">
        {targets.map((t) => {
          const key = targetKey(t);
          return (
            <label key={t.id} className="dt-field">
              <span>
                {t.label ?? t.member} {t.units ? <span className="dt-units">({t.units})</span> : null}
              </span>
              <input className="input small" inputMode="decimal" value={gains[key] ?? ''} onChange={(e) => onChange({ ...gains, [key]: e.target.value })} />
            </label>
          );
        })}
      </div>
      {sendLive && (
        <button type="button" className="btn small" disabled={sending || testActive} onClick={() => void send()}>
          <LineIcon className="dt-ic" d={LINE_ICONS.upload} size={14} />
          {sending ? 'Sending…' : 'Send these gains to the robot'}
        </button>
      )}
    </div>
  );
}

function ManualFeedbackCard({ step, targets, testActive }: { step: GatedStep; targets: DriveTarget[]; testActive: boolean }) {
  const state = useDrivePage((s) => s);
  const [gains, setGains] = useState<Record<string, string>>(() => initialGains(targets, state.acceptedValues, state.codeValues, null));
  const typed = targets
    .map((t) => ({ t, v: numOrUndef(gains[targetKey(t)] ?? '') }))
    .filter((x): x is { t: DriveTarget; v: number } => x.v !== undefined);
  const accept = () => {
    const a: TestAnalysis = {
      test: 'FEEDBACK',
      ok: true,
      reason: null,
      values: typed.map(({ t, v }) => ({ key: targetKey(t), label: t.label ?? t.member, value: v, units: t.units, estimator: "Typed from Road Runner's ManualFeedbackTuner" })),
      produces: ['feedback'],
      notes: [],
      warnings: [],
      canon: {},
    };
    drivePage.accept(a, 'default', [], testActive, true);
    notify(`Accepted ${typed.length === 1 ? 'one gain' : `${typed.length} gains`}.`, 'ok', { timeoutMs: 2500 });
  };
  return (
    <div className="dt-manual" data-manual-feedback>
      <p className="dt-small-note">{step.message}</p>
      {targets.length ? (
        <>
          <div className="table-box dt-table-box">
            <table className="table dt-table">
              <thead>
                <tr>
                  <th scope="col">Gain</th>
                  <th scope="col">In your code</th>
                  <th scope="col">Where</th>
                </tr>
              </thead>
              <tbody>
                {targets.map((t) => (
                  <tr key={t.id}>
                    <td>{t.label ?? t.member}</td>
                    <td className="mono">{valueText(state.codeValues[t.id])}</td>
                    <td className="dt-where">{state.codeWhere[t.id] ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <GainInputs targets={targets} gains={gains} onChange={setGains} testActive={testActive} />
          <button type="button" className="btn small primary" disabled={!typed.length || testActive} onClick={accept}>
            <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
            Accept the typed gains
          </button>
        </>
      ) : (
        <p className="dt-small-note">This drive has no feedback gains Kinetic knows.</p>
      )}
    </div>
  );
}
