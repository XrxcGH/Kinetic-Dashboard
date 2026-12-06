// Drive Tuning, step 2: Run tests (item 7 plan S11c; DRIVE-TUNING-SPEC §3.4 to §3.6, §5.5, §5.8).  The tests in order,
// each locked one with a lock icon and the result it needs; the selected test's card with what it does, its variants
// and settings, the Space card, the live graph (speeds, and power on a second axis), and the result of its last run:
// each value with the previous value, the change, the confidence (R², spread over trials), the units, and which
// estimator produced it.  The test starts from the safety column's control (hold-to-run for powered tests), which this
// step arms with the test's command and the §5.8 start gate.  Road Runner 1.0's feedback step runs through the team's
// own drive (OrderStep.follower "rr1": DriveFollowTests.TeamFeedback with the typed gains applied live); a manual step,
// should a profile have one, has the student type the gains from the library's own tuner.
import { useEffect, useId, useMemo, useState } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { saveTextFile } from '../../lib/files';
import { errorText } from '../../lib/text';
import { testSession, useTestSession } from '../../robot/testSession';
import { ScatterFit } from '../../tuning/ScatterFit';
import { gateSteps, TEST_LABELS, type GatedStep } from '../../tuning/drive/order';
import { targetsFor, toTestValueTarget, type DriveTarget, type ProfileId } from '../../tuning/drive/targetMap';
import { analyzeRun, BRAKE_ROOM_HINT, fmtPct, fmtValue, samplesCsv, type TestAnalysis } from './analyze';
import { changeText, getProjectValue, projectForRun, targetKey, valueText } from './applyModel';
import { analyzeContext, knownFromCode, useDevices, useTargets } from './driveData';
import { lastSeconds, LiveGraph, sampleSeries } from './LiveGraph';
import { drivePage, useDrivePage, type RunRecord } from './pageStore';
import { driveStartBlocked, hasSpaceAck, type DriveGate } from './pageState';
import { baseParams, hardwareCheck, localizerKnowns, orderContextFor, profileTargets, setupProblem, type DriveSetup } from './setupModel';
import { SpaceCard } from './SpaceCard';
import { isFullPower, isPowered, requiredVariants, rrGainProblems, runCardParams, TEST_INFO, variantsFor } from './testPlan';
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
      <p className="dt-body-hint">Run the tests in order; each one says what it needs and how much space. Start and STOP are in the safety column.</p>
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
                      useDrivePage.setState({ selectedTest: st.test });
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
        {selected && <TestCard key={selected.test} step={selected} gate={gate} batteryV={batteryV} testActive={testActive} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the test card

function numOrUndef(s: string): number | undefined {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) ? n : undefined;
}

function TestCard({ step, gate, batteryV, testActive }: { step: GatedStep; gate: DriveGate; batteryV: number | undefined; testActive: boolean }) {
  const test = step.test;
  const info = TEST_INFO[test];
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const devices = useDevices();
  const setup = state.setup;
  const profile = state.profile ?? 'measure';
  const drive = setup?.drive ?? 'mecanum';
  // The profile picks its own variants (Road Runner 1.0's FEEDBACK runs through its own drive, not the Kinetic follower).
  const variants = variantsFor(test, drive, profile);
  const [variant, setVariant] = useState(variants[0]?.id ?? 'default');
  const [distance, setDistance] = useState('');
  const [powerCap, setPowerCap] = useState('');
  const [tape, setTape] = useState('');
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
  const kineticFeedback = test === 'FEEDBACK' && profile === 'kinetic';
  // Road Runner 1.0's FEEDBACK runs through the team's own drive (OrderStep.follower "rr1"; DriveFollowTests.TeamFeedback).
  const teamFeedback = test === 'FEEDBACK' && step.follower === 'rr1';
  const gainInputs = kineticFeedback || teamFeedback;
  const gainProblems = useMemo(() => (teamFeedback ? rrGainProblems(drive, typedGains) : []), [teamFeedback, drive, typedGains]);

  const spec = useMemo(() => {
    if (!startable || !setup) return null;
    const base = baseParams(setup, localizerKnowns(profile, setup, known));
    const accepted: Record<string, number | string | boolean> = {};
    for (const v of Object.values(state.acceptedValues)) accepted[v.key] = v.value;
    const extra: Record<string, unknown> = kineticFeedback ? { project: projectForRun(state.project?.projectJson ?? null, targets, { ...accepted, ...typedGains }) } : {};
    const params = runCardParams({
      test,
      follower: step.follower,
      profile,
      drive,
      base,
      opts: { variant, distanceIn: numOrUndef(distance), powerCap: numOrUndef(powerCap) },
      knowns: {
        'kS.V': known['kS.V'],
        'kV.Vin': known['kV.Vin'],
        headingBrakeA: state.canon.headingBrakeA,
        headingBrakeB: state.canon.headingBrakeB,
        headingKP: typeof state.acceptedValues['headingFeedback.kP']?.value === 'number' ? (state.acceptedValues['headingFeedback.kP'].value as number) : undefined,
      },
      typedGains,
      extra,
    });
    return { test, target: { kind: 'drive' as const, group: profile }, params };
  }, [startable, setup, known, state.acceptedValues, state.project, state.canon, kineticFeedback, targets, typedGains, test, variant, distance, powerCap, profile, drive, step.follower]);

  const nameProblem = setup ? setupProblem(hardwareCheck(setup, devices)) : 'Finish Setup first.';
  const spaceOk = hasSpaceAck(state.acks, profile, test);
  const fullPower = isFullPower(test);
  const prereqOk = step.state === 'ready' || step.state === 'done';
  const gateReason = driveStartBlocked({
    gate,
    batteryV,
    prerequisitesMet: prereqOk,
    prerequisiteReason: step.message,
    spaceAcknowledged: spaceOk,
    fullPowerConfirmed: state.acks.fullPower,
    fullPower,
  });
  const fieldProblem =
    numOrUndef(powerCap) !== undefined && !((numOrUndef(powerCap) as number) > 0 && (numOrUndef(powerCap) as number) <= 1)
      ? 'The power cap must be above 0 and at most 1.'
      : numOrUndef(distance) !== undefined && !((numOrUndef(distance) as number) > 0)
        ? 'The distance must be above 0.'
        : null;
  const blockedReason = gateReason ?? nameProblem ?? fieldProblem;
  const powered = isPowered(test, variant);
  const label = TEST_LABELS[test];

  // Arm the safety column's start control with this test; disarm when the card goes away.
  useEffect(() => {
    if (!spec) {
      drivePage.setArmed(null);
      return;
    }
    drivePage.setArmed({
      spec,
      holdToRun: powered,
      blockedReason,
      label: powered ? `Hold to run: ${label}` : `Start: ${label}`,
      variant,
      inputs: { typedDistanceIn: numOrUndef(tape), typedGains: gainInputs ? typedGains : undefined },
    });
  }, [spec, powered, blockedReason, label, variant, tape, gainInputs, typedGains]);
  useEffect(() => () => drivePage.setArmed(null), []);

  const runs = state.runs.filter((r) => r.test === test);
  const latest = [...runs].reverse().find((r) => r.variant === variant) ?? runs[runs.length - 1] ?? null;
  const required = requiredVariants(test, profile, drive);
  const acceptedVariants = state.acceptedVariants[test] ?? [];

  return (
    <article className="dt-testcard" aria-labelledby={`${id}-t`} data-test-card={test}>
      <header className="dt-testcard-head">
        <h3 id={`${id}-t`} className="dt-card-title">
          {label}
        </h3>
        <span className={`badge ${step.state === 'done' ? 'ok' : step.state === 'blocked' ? 'warn' : 'info'}`}>
          <LineIcon className="dt-ic" d={STATE_ICON[step.state]} size={12} />
          {STATE_WORD[step.state]}
        </span>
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
          <p className="dt-small-note">{info.how}</p>
          {required.length > 0 && (
            <p className="dt-small-note">
              Run it both ways: {required.map((r) => `${r === 'left' ? 'left' : 'forward'} ${acceptedVariants.includes(r) ? '(accepted)' : '(not yet)'}`).join(' and ')}.
            </p>
          )}
          {variants.length > 1 && (
            <fieldset className="dt-variants" disabled={testActive}>
              <legend className="dt-legend">How to run it</legend>
              {variants.map((v) => (
                <label key={v.id} className="dt-checkline">
                  <input type="radio" name={`${id}-v`} value={v.id} checked={variant === v.id} onChange={() => setVariant(v.id)} />
                  <span>{v.label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="dt-form-grid">
            {info.defaultDistanceIn != null && (
              <label className="dt-field">
                <span>Lane distance (in)</span>
                <input className="input small" inputMode="decimal" placeholder={`${info.defaultDistanceIn} (default)`} value={distance} onChange={(e) => setDistance(e.target.value)} disabled={testActive} />
              </label>
            )}
            {powered && (
              <label className="dt-field">
                <span>Power cap (0 to 1)</span>
                <input className="input small" inputMode="decimal" placeholder="Test default" value={powerCap} onChange={(e) => setPowerCap(e.target.value)} disabled={testActive} />
              </label>
            )}
            {(test === 'PUSH_FORWARD' || test === 'PUSH_LATERAL' || (test === 'OTOS' && variant === 'linear')) && (
              <label className="dt-field">
                <span>Tape-measure distance (in)</span>
                <input className="input small" inputMode="decimal" placeholder="Optional for pushes" value={tape} onChange={(e) => setTape(e.target.value)} />
              </label>
            )}
          </div>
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
          <SpaceCard
            test={test}
            variant={variant}
            distanceIn={numOrUndef(distance)}
            acknowledged={spaceOk}
            fullPower={fullPower}
            fullPowerConfirmed={state.acks.fullPower}
            onAcknowledge={() => drivePage.acknowledgeSpace(test)}
            onConfirmFullPower={() => drivePage.confirmFullPower()}
          />
          <p className={`dt-inline-note ${blockedReason ? 'dt-note-warn' : ''}`} data-start-state>
            <LineIcon className="dt-ic" d={blockedReason ? LINE_ICONS.lock : LINE_ICONS.check} size={14} />
            {blockedReason ? `Cannot start yet: ${blockedReason}` : `Ready: ${powered ? 'hold the run button in the safety column.' : 'press Start in the safety column.'}`}
          </p>
          <LivePanel test={test} latest={latest} />
          {latest && <ResultCard key={latest.id} record={latest} required={required} testActive={testActive} tapeIn={numOrUndef(tape)} />}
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

// ------------------------------------------------------------------------------------------------ live graph

function LivePanel({ test, latest }: { test: DriveTestKind; latest: RunRecord | null }) {
  const phase = useTestSession((s) => s.phase);
  const running = useTestSession((s) => s.test === test && s.target?.kind === 'drive' && (s.phase === 'starting' || s.phase === 'running' || s.phase === 'stopping'));
  const version = useTestSession((s) => s.samplesVersion);
  const values = useTestSession((s) => s.values);
  const data = useMemo(() => {
    if (running) {
      const smp = testSession.getSamples();
      return sampleSeries(smp.columns, smp.rows);
    }
    return latest ? sampleSeries(latest.run.columns, latest.run.rows) : { x: [], series: [] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, version, latest, phase]);
  // While a test runs the graph shows the last few seconds (5 s by default, FTC Dashboard's habit) and can be paused
  // with its own button (never a key); a finished run shows whole.
  const [windowS, setWindowS] = useState('5');
  const [paused, setPaused] = useState<ReturnType<typeof sampleSeries> | null>(null);
  useEffect(() => {
    if (!running) setPaused(null);
  }, [running]);
  const win = numOrUndef(windowS);
  const live = running ? lastSeconds(data, win !== undefined && win > 0 ? win : 5) : data;
  const shown = paused ?? live;
  const readouts = running ? Object.entries(values).slice(0, 6) : [];
  if (!data.x.length && !running) return null;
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
      <div className="dt-graph-tools">
        <label className="dt-field dt-field-window">
          <span>Live window (s)</span>
          <input className="input small" inputMode="decimal" value={windowS} onChange={(e) => setWindowS(e.target.value)} />
        </label>
        {running ? (
          <button type="button" className="btn small ghost" onClick={() => setPaused(paused ? null : live)}>
            <LineIcon className="dt-ic" d={paused ? LINE_ICONS.play : LINE_ICONS.pause} size={14} />
            {paused ? 'Resume graph' : 'Pause graph'}
          </button>
        ) : (
          <span className="dt-small-note">The whole run is shown.</span>
        )}
      </div>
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

function ResultCard({ record, required, testActive, tapeIn }: { record: RunRecord; required: string[]; testActive: boolean; tapeIn?: number }) {
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const [exclude, setExclude] = useState<boolean[] | undefined>(undefined);
  const ctx = useMemo(
    () =>
      analyzeContext(state, targets, record.params, {
        typedDistanceIn: tapeIn ?? record.inputs?.typedDistanceIn,
        typedGains: record.inputs?.typedGains,
        doneVariants: state.acceptedVariants[record.test],
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.profile, state.setup, state.canon, state.codeValues, state.project, state.acceptedVariants, targets, record, tapeIn],
  );
  // The scatter comes from the first analysis, so its points stay the same while the student excludes some.
  const base = useMemo(() => analyzeRun(record.run, ctx), [record.run, ctx]);
  const a: TestAnalysis = useMemo(() => (exclude ? analyzeRun(record.run, ctx, exclude) : base), [record.run, ctx, exclude, base]);
  const accepted = a.values.length > 0 && a.values.every((v) => state.acceptedValues[v.key]?.value === v.value);
  const doneOnly = a.ok && a.values.length === 0;
  const markedDone = doneOnly && (state.acceptedVariants[a.test] ?? []).includes(record.variant);
  // The BRAKE room hint on a failed run, unless the refusal above already says it.
  const brakeFail = record.test === 'BRAKE' && !record.run.ok && !a.reason?.includes(BRAKE_ROOM_HINT);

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

  return (
    <section className="dt-result" aria-label="Result" data-result-card={record.test}>
      <header className="dt-result-head">
        <LineIcon className="dt-ic" d={a.ok ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
        <h4 className="dt-result-title">{a.ok ? 'Result' : 'No result to accept'}</h4>
        <span className="dt-small-note">
          {new Date(record.time).toLocaleTimeString()}
          {record.variant !== 'default' ? `, ${record.variant}` : ''}
        </span>
      </header>
      {(record.stopReason || !record.run.ok) && (
        <p className="dt-inline-note dt-note-warn">
          <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={14} />
          Stop reason: {record.stopReason || record.run.message || 'The test did not finish.'}
        </p>
      )}
      {!a.ok && a.reason && <p className="dt-small-note">{a.reason}</p>}
      {brakeFail && (
        <p className="dt-inline-note dt-note-warn" data-brake-hint>
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          {BRAKE_ROOM_HINT}
        </p>
      )}
      {a.values.length > 0 && (
        <div className="table-box dt-table-box">
          <table className="table dt-table dt-table-stack">
            <thead>
              <tr>
                <th scope="col">Value</th>
                <th scope="col">Measured</th>
                <th scope="col">Before</th>
                <th scope="col">Change</th>
                <th scope="col">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {a.values.map((v) => {
                const prev = previous(v.key);
                const conf = [v.r2 != null ? `R² ${v.r2.toFixed(3)}` : '', v.spread != null ? `spread ${fmtPct(v.spread)}` : '', v.n != null ? `n ${v.n}` : ''].filter(Boolean).join(', ');
                return (
                  <tr key={v.key}>
                    <td>
                      <span className="dt-value-label">{v.label}</span>
                      <span className="dt-estimator">{v.suggestion ? `${v.estimator} (suggestion)` : v.estimator}</span>
                    </td>
                    <td className="mono" data-label="Measured">
                      {valueText(v.value)} <span className="dt-units">{v.units}</span>
                      {v.inches && <span className="dt-estimator">{v.inches}</span>}
                    </td>
                    <td className="mono" data-label="Before">{valueText(prev)}</td>
                    <td data-label="Change">{changeText(prev, v.value)}</td>
                    <td data-label="Confidence">{conf || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {a.warnings.length > 0 && (
        <ul className="dt-checks">
          {a.warnings.map((w) => (
            <li key={w} className="dt-check dt-check-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
              <span>{w}</span>
            </li>
          ))}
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
      <div className="dt-actions">
        {a.ok && (
          <button
            type="button"
            className="btn small primary"
            disabled={testActive || accepted || markedDone}
            data-accept
            onClick={() => {
              drivePage.accept(a, record.variant, required, testActive);
              notify(a.values.length ? `Accepted ${a.values.length === 1 ? 'one value' : `${a.values.length} values`} from ${TEST_LABELS[a.test]}.` : `${TEST_LABELS[a.test]} marked done.`, 'ok', { timeoutMs: 2500 });
            }}
          >
            <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
            {accepted ? 'Accepted' : doneOnly ? (markedDone ? 'Marked done' : 'Mark done') : 'Accept values'}
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => void exportCsv()} disabled={!record.run.rows.length}>
          <LineIcon className="dt-ic" d={LINE_ICONS.download} size={14} />
          Export CSV
        </button>
      </div>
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
