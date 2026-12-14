// Drive Tuning, step 4: Confirm and try it (item 7 plan S11d, item 10 S46; DRIVE-TUNING-SPEC §3.7, §5.7).  The
// checklist says, with an icon and words each, whether the new values are on the robot, written to the code, and
// deployed.  The path picker offers the shapes the team's own follower takes (Pedro Pathing 3: Line, Curve,
// Interpolation, and Hold; Pedro Pathing 2.x: Line, Hold, Circle, and Triangle; Road Runner 1.0: Line and RR spline)
// and, as a check of the localizer, the Kinetic follower's Line, Strafe, Square, and Turn (Line and Turn on a tank
// drive).  The table compares the last run of the path before the latest apply with the last one after it, from the
// same follower, and says "Not measured" for a metric the run does not send; a run the robot refuses shows the robot's
// own sentence.  The graph lays their tracking errors over each other.  Revert puts back the values the robot and the
// code had before Kinetic changed them.
//
// One person (SOLO-TESTING-SPEC §4.2): the card has its own "Run route" (one click, a 3 s countdown, then the robot
// drives the route and ends by itself).  Hold is Walk-up: a longer countdown to reach the robot, no time budget sent (the
// robot's computed cap, about 16.5 s, is already short), and no power cap (the team follower refuses one below 1).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TargetEditResult } from '@shared/ipc';
import { askConfirm } from '../../components/Modal';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { isElectron, native } from '../../lib/ipc';
import { errorText, plural } from '../../lib/text';
import { testSession } from '../../robot/testSession';
import { TestControls, type StartFn } from '../../tuning/TestControls';
import { isPoweredKind, usesHoldPath } from '../../tuning/runModel';
import { useRunBusy, useRunSettings } from '../../tuning/runSettings';
import type { ValidationRun } from '../../tuning/drive/order';
import { kineticMap } from '../../tuning/drive/profiles';
import { toTestValueTarget } from '../../tuning/drive/targetMap';
import { isProjectJson, projectForRun, sameValue, setProjectValues, targetEdit, targetsForKey, valueText, WRITE_STATUS_WORDS, type ProjectValue } from './applyModel';
import {
  alignTraces,
  beforeAfter,
  compareTable,
  confirmChecklist,
  FOLLOWER_NAMES,
  followerInText,
  followerOfParams,
  lastRunProblem,
  metricsSummary,
  NOT_MEASURED,
  overlaySeries,
  overlayTrace,
  pathTravel,
  validationFollowers,
  validationParams,
  validationPaths,
  validationTurnGeometry,
  type CheckState,
  type ValidationFollower,
} from './confirmModel';
import { knownFromCode, useDevices, useSimulator, useTargets } from './driveData';
import { LiveGraph, type GraphSeries } from './LiveGraph';
import { drivePage, useDrivePage } from './pageStore';
import { driveStartBlocked, hasSpaceAck, type DriveGate } from './pageState';
import { writeProjectValues } from './projectWrite';
import { baseParams, hardwareCheck, localizerKnowns, setupProblem } from './setupModel';
import { onStartCapture, useCardChord } from './RunStep';
import { SpaceCard, SpaceGlance } from './SpaceCard';
import { confirmCapS, confirmInstruction, confirmKind, soloWatch } from './soloPlan';
import { spaceLines, VALIDATION_WORDS } from './testPlan';

const CHECK_ICON: Record<CheckState, string> = { done: LINE_ICONS.check, todo: LINE_ICONS.warn, partial: LINE_ICONS.warn, notNeeded: LINE_ICONS.info };
const CHECK_LEVEL: Record<CheckState, string> = { done: 'ok', todo: 'warn', partial: 'warn', notNeeded: 'unknown' };
const CHECK_WORD: Record<CheckState, string> = { done: 'Done', todo: 'Not yet', partial: 'Partly', notNeeded: 'Not needed' };

/** The gamepad chord target key of a Confirm run (the follower and the path the person picked). */
function chordKeyFor(f: ValidationFollower, run: ValidationRun): string {
  return f === 'kinetic' ? `VALIDATE:${run}` : `VALIDATE:${f}:${run}`;
}

export function ConfirmStep({ gate, batteryV, testActive }: { gate: DriveGate; batteryV: number | undefined; testActive: boolean }) {
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const devices = useDevices();
  const simulator = useSimulator();
  const setup = state.setup;
  const profile = state.profile ?? 'measure';
  const drive = setup?.drive ?? 'mecanum';
  const followers = validationFollowers(profile);
  // The follower and path open on the latest kept run's, when this profile offers them; else the team's own follower.
  const [follower, setFollowerState] = useState<ValidationFollower>(() => {
    const last = state.validations[state.validations.length - 1];
    const f = last?.metrics.follower ?? 'kinetic';
    return last && followers.includes(f) ? f : followers[0];
  });
  const shownFollower = followers.includes(follower) ? follower : followers[0];
  const runs = validationPaths(shownFollower, drive);
  const [picked, setKind] = useState<ValidationRun>(() => {
    const last = state.validations[state.validations.length - 1];
    return last && runs.includes(last.run) && (last.metrics.follower ?? 'kinetic') === shownFollower ? last.run : runs[0];
  });
  const kind = runs.includes(picked) ? picked : runs[0];
  const setFollower = (f: ValidationFollower) => {
    setFollowerState(f);
    const k = validationPaths(f, drive).includes(picked) ? picked : validationPaths(f, drive)[0];
    if (k !== picked) setKind(k);
    useDrivePage.setState({ chordKey: chordKeyFor(f, k) });
  };
  const pickRun = (r: ValidationRun) => {
    setKind(r);
    // A pick at the laptop makes it the gamepad chord target (SOLO-TESTING-SPEC §2.7).
    useDrivePage.setState({ chordKey: chordKeyFor(shownFollower, r) });
  };
  const runSettings = useRunSettings();
  const runBusy = useRunBusy();
  const locked = testActive || runBusy;
  const startRef = useRef<StartFn | null>(null);
  const [busy, setBusy] = useState(false);

  // The accepted values with their targets, for the checklist and Revert.
  const rows = useMemo(
    () => Object.values(state.acceptedValues).flatMap((v) => targetsForKey(targets, v.key).map((t) => ({ v, t }))),
    [state.acceptedValues, targets],
  );
  const live = rows.filter((r) => toTestValueTarget(r.t));
  const writable = rows.filter((r) => !r.t.advisory);
  const checklist = confirmChecklist({
    liveTotal: live.length,
    liveDone: live.filter((r) => sameValue(state.targetLog[r.t.id]?.liveApplied, r.v.value)).length,
    writeTotal: writable.length,
    writeDone: writable.filter((r) => sameValue(state.targetLog[r.t.id]?.lastWritten, r.v.value)).length,
    deployNeeded: writable.some((r) => state.targetLog[r.t.id]?.lastWritten !== undefined) || rows.some((r) => r.t.applies === 'deploy'),
    deployed: state.deployed,
    simulator,
  });

  // The validation run's command: the team's own follower (the path and params.follower; the robot builds the path from
  // the follower that Rebuild made), or the Kinetic follower with this profile's values (the project for the Kinetic
  // follower; the measured feedforward and limits otherwise).
  const known = useMemo(() => ({ ...knownFromCode(state.profile, targets, state.codeValues, state.project?.projectJson ?? null), ...state.canon }), [state.profile, targets, state.codeValues, state.project, state.canon]);
  const spec = useMemo(() => {
    if (!setup) return null;
    const lk = localizerKnowns(profile, setup, known);
    if (shownFollower !== 'kinetic') {
      return { test: 'VALIDATE' as const, target: { kind: 'drive' as const, group: profile }, params: { ...baseParams(setup, lk), ...validationParams(shownFollower, kind) } };
    }
    let project: Record<string, unknown>;
    if (profile === 'kinetic') {
      const accepted: Record<string, number | string | boolean> = {};
      for (const v of Object.values(state.acceptedValues)) accepted[v.key] = v.value;
      project = projectForRun(state.project?.projectJson ?? null, targets, accepted);
    } else {
      const vals: Record<string, number> = {};
      if (known['kV.Vin'] > 0) vals.kV = known['kV.Vin'] / 12;
      if (known['kS.V'] > 0) vals.kS = known['kS.V'] / 12;
      if (known['kA.Vin2'] > 0) vals.kA = known['kA.Vin2'] / 12;
      if (state.canon.vmaxForward > 0) vals.maxWheelSpeedIn = state.canon.vmaxForward;
      project = projectForRun(null, kineticMap.targets, vals);
      // The profile's track width has its own meaning (Road Runner's is the turn radius on mecanum): the follower gets a
      // track width and wheelbase that turn like the measured robot.
      const g = validationTurnGeometry(lk.turnDiameterIn, known.wheelbaseIn);
      if (g) project = setProjectValues(project, [{ path: ['robot'], key: 'trackWidthIn', value: g.trackWidthIn }, { path: ['robot'], key: 'wheelbaseIn', value: g.wheelbaseIn }]);
    }
    const params = { ...baseParams(setup, lk), ...validationParams('kinetic', kind), project };
    return { test: 'VALIDATE' as const, target: { kind: 'drive' as const, group: profile }, params };
  }, [setup, profile, state.acceptedValues, state.project, state.canon, targets, known, kind, shownFollower]);

  const ackKey = shownFollower === 'kinetic' ? `VALIDATE:${kind}` : `VALIDATE:${shownFollower}:${kind}`;
  const spaceOk = hasSpaceAck(state.acks, profile, ackKey);
  const runKind = confirmKind(kind);
  const holdPath = usesHoldPath(runKind, runSettings.requireHold);
  // Click mode: "Space is clear: start" records the Space card's acknowledgment, so it is not a block here.
  const ackOnStart = !holdPath;
  const blockedReason =
    driveStartBlocked({ gate, batteryV, prerequisitesMet: true, spaceAcknowledged: ackOnStart || spaceOk }) ??
    (setup ? setupProblem(hardwareCheck(setup, devices)) : 'Finish Setup first.');
  const runLabel = holdPath ? `Hold to run: ${kind}` : `Run route: ${kind}`;
  const powered = isPoweredKind(runKind);

  useEffect(() => {
    if (!spec) {
      drivePage.setArmed(null);
      return;
    }
    drivePage.setArmed({ spec, holdToRun: powered, blockedReason, label: runLabel, variant: kind });
  }, [spec, blockedReason, kind, runLabel, powered]);
  useEffect(() => () => drivePage.setArmed(null), []);
  const chordKey = chordKeyFor(shownFollower, kind);
  useCardChord(chordKey, startRef);

  const { before, after } = beforeAfter(state.validations, kind, state.applyTime, shownFollower);
  const table = compareTable(before?.metrics ?? null, after?.metrics ?? null, kind);
  const problem = lastRunProblem(state.runs, kind, shownFollower);
  const series = overlaySeries(kind, shownFollower);

  // The overlaid tracking errors of the before and after runs (this path and follower, finished runs only).
  const overlay = useMemo(() => {
    const recs = state.runs.filter((r) => r.test === 'VALIDATE' && r.variant === kind && r.run.ok && followerOfParams(r.params) === shownFollower);
    const pick = (b: boolean) => [...recs].reverse().find((r) => (state.applyTime != null && r.time < state.applyTime) === b);
    const parts: { label: string; dash: boolean; rec: (typeof recs)[number] | undefined }[] = [
      { label: 'Before', dash: true, rec: pick(true) },
      { label: 'After', dash: false, rec: pick(false) },
    ];
    const traces: { label: string; dash: boolean; t: number[]; y: number[]; color: number }[] = [];
    for (const p of parts) {
      if (!p.rec) continue;
      const tr = overlayTrace(p.rec.run, kind, shownFollower);
      if (tr) traces.push({ label: `${p.label}: ${series.label}`, dash: p.dash, t: tr.t, y: tr.y, color: p.dash ? 1 : 0 });
    }
    if (!traces.length) return null;
    const a = alignTraces(traces);
    const graph: GraphSeries[] = traces.map((tr, i) => ({ label: tr.label, data: a.ys[i], axis: 'left', dash: tr.dash, color: tr.color }));
    return { x: a.x, series: graph };
  }, [state.runs, state.applyTime, kind, shownFollower, series.label]);

  const revert = async () => {
    const liveBack = gate.ready ? rows.filter((r) => toTestValueTarget(r.t) && state.targetLog[r.t.id]?.liveBefore !== undefined) : [];
    const codeBack = rows.filter((r) => state.targetLog[r.t.id]?.codeBefore !== undefined && state.targetLog[r.t.id]?.lastWritten !== undefined);
    if (!liveBack.length && !codeBack.length) {
      notify('Nothing to revert: Kinetic has not changed a value it can put back.', 'info');
      return;
    }
    const dir = state.project?.dir;
    const java = isElectron && dir ? codeBack.filter((r) => !isProjectJson(r.t)) : [];
    const json = isElectron ? codeBack.filter((r) => isProjectJson(r.t)) : [];
    const javaEdits = java
      .map((r) => targetEdit(r.t, state.targetLog[r.t.id].codeBefore as number | string | boolean, { lastWritten: state.targetLog[r.t.id].lastWritten, ownership: 'useKinetic' }))
      .filter((e): e is NonNullable<typeof e> => !!e && !/\{/.test(e.file));
    // The diff first (a dry run through the same writer), so the student sees every code change before it is made.
    let dry: TargetEditResult[] = [];
    setBusy(true);
    try {
      if (javaEdits.length && dir) dry = await native.source.writeTargets(dir, javaEdits, true);
    } catch (e) {
      setBusy(false);
      notify(`Could not read your code: ${errorText(e)}`, 'err');
      return;
    }
    setBusy(false);
    const diff = [
      ...dry
        .filter((x) => x.status === 'ok' && x.before !== x.after)
        .map((x) => ({ id: x.id, where: `${x.file.replace(/\\/g, '/').split('/').slice(-1)[0]}${x.line ? `:${x.line}` : ''}`, before: x.before ?? '', after: x.after ?? '' })),
      ...json.map((r) => {
        const path = [...r.t.classChain, r.t.member].join('.');
        return { id: r.t.id, where: 'kinetic.project.json', before: `${path}: ${valueText(state.targetLog[r.t.id].lastWritten)}`, after: `${path}: ${valueText(state.targetLog[r.t.id].codeBefore)}` };
      }),
    ];
    const ok = await askConfirm({
      title: 'Revert the tuned values?',
      message: (
        <>
          <p>
            Kinetic puts back {plural(liveBack.length, 'value')} on the robot and {java.length + json.length} in your code, as they were before Drive Tuning
            changed them. Each file is copied first.
          </p>
          {diff.length > 0 && (
            <ul className="dt-diff" aria-label="Code changes">
              {diff.map((d) => (
                <li key={d.id} className="dt-diff-item">
                  <span className="dt-where">{d.where}</span>
                  <div className="diff-before">{d.before}</div>
                  <div className="diff-after">{d.after}</div>
                </li>
              ))}
            </ul>
          )}
        </>
      ),
      okLabel: 'Revert',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    let n = 0;
    const failed: string[] = [];
    try {
      for (const r of liveBack) {
        const log = state.targetLog[r.t.id];
        const res = await testSession.apply(toTestValueTarget(r.t)!, log.liveBefore, 'drive');
        if (res.error) {
          failed.push(`${r.t.label ?? r.t.member} on the robot: ${res.error}`);
          continue;
        }
        drivePage.logTarget(r.t.id, { liveApplied: log.liveBefore, readBack: res.readBack, liveTime: Date.now() });
        n++;
      }
      const codeValues = { ...useDrivePage.getState().codeValues };
      if (javaEdits.length && dir) {
        const baseHashes: Record<string, string> = {};
        for (const x of dry) if (x.baseHash) baseHashes[x.file] = x.baseHash;
        const res = await native.source.writeTargets(dir, javaEdits, false, { baseHashes });
        for (const x of res) {
          const r = java.find((j) => j.t.id === x.id);
          if (!r) continue;
          if (x.status === 'ok' || x.status === 'unchanged') {
            const back = state.targetLog[r.t.id].codeBefore;
            drivePage.logTarget(r.t.id, { lastWritten: back });
            codeValues[r.t.id] = back;
            n++;
          } else failed.push(`${r.t.label ?? r.t.member} in your code: ${WRITE_STATUS_WORDS[x.status].toLowerCase()}`);
        }
      }
      if (json.length) {
        const values: ProjectValue[] = json.map((r) => ({ path: r.t.classChain, key: r.t.member, value: state.targetLog[r.t.id].codeBefore as number | string | boolean }));
        const saved = await writeProjectValues(state.project?.projectJsonFolder ?? null, values);
        for (const r of json) {
          const back = state.targetLog[r.t.id].codeBefore;
          drivePage.logTarget(r.t.id, { lastWritten: back });
          codeValues[r.t.id] = back;
        }
        n += json.length;
        const project = useDrivePage.getState().project;
        if (project) useDrivePage.setState({ project: { ...project, projectJson: saved } });
      }
      useDrivePage.setState({ codeValues });
      drivePage.update({ applyTime: Date.now() }, testActive);
      if (failed.length) notify(`Reverted ${n === 1 ? 'one value' : `${n} values`}. Not reverted: ${failed.join('; ')}.`, 'warn');
      else notify(`Reverted ${n === 1 ? 'one value' : `${n} values`}.`, 'ok', { timeoutMs: 3000 });
    } catch (e) {
      notify(`Revert stopped: ${errorText(e)}`, 'err');
    }
    setBusy(false);
  };

  const words = VALIDATION_WORDS[kind];
  return (
    <div className="dt-step-body fade-in" data-step-body="confirm">
      <h2 className="dt-body-title">Confirm and try it</h2>
      <p className="dt-body-hint">Check that the new values are in use, then drive the validation runs.</p>

      <section className="dt-card" aria-label="Checklist">
        <h3 className="dt-card-title">Checklist</h3>
        <ul className="dt-checks" data-confirm-checklist>
          {checklist.map((c) => (
            <li key={c.id} className={`dt-check dt-check-${CHECK_LEVEL[c.state]}`}>
              <LineIcon className="dt-ic" d={CHECK_ICON[c.state]} size={16} />
              <span>
                <strong>
                  {c.label}: {CHECK_WORD[c.state]}.
                </strong>{' '}
                {c.text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="dt-card" aria-label="Validation runs">
        <h3 className="dt-card-title">Validation runs</h3>
        <p className="dt-small-note">
          {shownFollower === 'kinetic'
            ? followers.length > 1
              ? "Each run drives the Kinetic follower over your localizer: it checks the localizer and drive values, not your follower's gains."
              : 'Each run drives the Kinetic follower over your localizer.'
            : `Each run hands the path to ${followerInText(shownFollower)} on the robot and measures it with your localizer; if the robot has not built it yet, the run stops and says so.`}{' '}
          Run one before you apply and one after to compare, or only one after to check.
        </p>
        {followers.length > 1 && (
          <fieldset className="dt-variants" disabled={locked} data-validation-follower>
            <legend className="dt-legend">Follower</legend>
            {followers.map((f) => (
              <label key={f} className="dt-checkline">
                <input type="radio" name="dt-validate-follower" checked={shownFollower === f} onChange={() => setFollower(f)} />
                <span>{f === 'kinetic' ? 'The Kinetic follower over your localizer (a localizer check)' : FOLLOWER_NAMES[f]}</span>
              </label>
            ))}
          </fieldset>
        )}
        <fieldset className="dt-variants" disabled={locked} data-validation-paths={shownFollower}>
          <legend className="dt-legend">Path</legend>
          {runs.map((r) => (
            <label key={r} className="dt-checkline">
              <input type="radio" name="dt-validate-run" value={r} checked={kind === r} onChange={() => pickRun(r)} />
              <span>
                {r}: {VALIDATION_WORDS[r].what}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="dt-start" data-start-block onClickCapture={onStartCapture(chordKey)}>
          {!blockedReason && (
            <p className="dt-inline-note">
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              {holdPath ? 'Ready: hold the run button.' : ackOnStart && !spaceOk ? 'Ready: check the space below, then start.' : 'Ready: press Run route.'}
            </p>
          )}
          <TestControls
            spec={spec}
            holdToRun={powered}
            kind={runKind}
            blockedReason={blockedReason}
            startLabel={runLabel}
            escToStop={false}
            showFault={false}
            title={`${kind} route`}
            budgetS={confirmCapS(kind)}
            instruction={confirmInstruction(kind)}
            ack={ackOnStart && !spaceOk ? 'space' : null}
            onAck={() => drivePage.acknowledgeSpace(ackKey)}
            startRef={startRef}
            watch={soloWatch('VALIDATE', state.canon.inPerTick, state.setup?.localizer)}
            space={<SpaceGlance area={{ lengthIn: words.space.lengthIn, widthIn: words.space.widthIn, travel: pathTravel(kind) }} line={spaceLines(words.space.lengthIn, words.space.widthIn, words.space.text)[0]} />}
          />
        </div>
        <SpaceCard
          test="VALIDATE"
          variant={kind}
          acknowledged={spaceOk}
          fullPower={false}
          fullPowerConfirmed={state.acks.fullPower}
          onAcknowledge={() => drivePage.acknowledgeSpace(ackKey)}
          onConfirmFullPower={() => drivePage.confirmFullPower()}
          titleOverride={`Space for ${kind}`}
          linesOverride={spaceLines(words.space.lengthIn, words.space.widthIn, words.space.text)}
          areaOverride={{ lengthIn: words.space.lengthIn, widthIn: words.space.widthIn, travel: pathTravel(kind) }}
          ackOnStart={ackOnStart}
        />
        {problem && (
          <p className="dt-inline-note dt-note-warn" role="status" data-validation-problem>
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
            <span>
              The last {kind} run stopped: {problem}
            </span>
          </p>
        )}
        <div className="table-box dt-table-box">
          <table className="table dt-table" data-validation-table data-validation-follower-table={shownFollower}>
            <caption className="sr-only">
              {kind} with {followerInText(shownFollower)}: before and after
            </caption>
            <thead>
              <tr>
                <th scope="col">{kind}</th>
                <th scope="col">Before</th>
                <th scope="col">After</th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.label}>
                  <td>
                    {r.label} <span className="dt-units">({r.units})</span>
                    {r.note && <span className="dt-estimator">{r.note}</span>}
                  </td>
                  <td className={r.before === NOT_MEASURED ? undefined : 'mono'}>{r.before}</td>
                  <td className={r.after === NOT_MEASURED ? undefined : 'mono'}>{r.after}</td>
                  <td>{r.verdict || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {after && <p className="dt-small-note">Latest: {metricsSummary(after.metrics)}</p>}
        {!before && !after && (
          <p className="dt-small-note">
            {holdPath ? `No ${kind} run yet. Hold the run button to drive it.` : `No ${kind} run yet. Press Run route to drive it.`}
          </p>
        )}
        {overlay && <LiveGraph x={overlay.x} series={overlay.series} leftLabel={series.axis} label={`${kind} tracking error, before and after`} height={180} />}
      </section>

      <section className="dt-card" aria-label="Revert">
        <h3 className="dt-card-title">Revert</h3>
        <p className="dt-small-note">Puts back what the robot and your code had before Drive Tuning changed them, live and in code.</p>
        <div className="dt-actions">
          <button type="button" className="btn small warn" disabled={busy || testActive} onClick={() => void revert()}>
            <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
            {busy ? 'Reverting…' : 'Revert live and in code'}
          </button>
        </div>
      </section>
    </div>
  );
}
