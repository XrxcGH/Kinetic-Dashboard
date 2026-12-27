// Drive Tuning, Run tests: the FEEDBACK gain history and the optional refine (item 10 S47; DRIVE-TUNING-SPEC §3.5
// FEEDBACK row, D13).  Every FEEDBACK trial of this session with the gains it ran with and, per pass, its step metrics
// (overshoot, settling time, and the peak and RMS cross-track, heading, and along-track errors; "Not measured" where
// the follower sends none, as Road Runner's TeamFeedback does for along-track).  The history follows the PID tuner's
// pattern (widgets/special/TunerWidgets.tsx GainSet: time, gains, a note), newest first, and Restore puts a past set
// back in the gain fields.  The refine (tuning/drive/feedbackSearch.ts) is never on by default: the student starts it,
// and each proposal only fills the gain fields; the student starts the trial from the safety column as usual.
// Mounted by RunTestCard.tsx for FEEDBACK only; Pedro Pathing 2.x's PIDF_LOOP results stay read-only until H3.
import { useId, useMemo } from 'react';
import type { DriveKind } from '../../tuning/drive/targetMap';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import {
  boundText,
  feedbackBounds,
  feedbackTrials,
  REFINE_TRIAL_CAP,
  refineStep,
  type FeedbackFollower,
  type FeedbackTrial,
  type PassMetrics,
} from '../../tuning/drive/feedbackSearch';
import { fmtValue } from './analysisHelpers';
import { drivePage, useDrivePage } from './pageStore';

const NOT_MEASURED = 'Not measured';

function amount(v: number | null, unit: string): string {
  return v == null ? NOT_MEASURED : `${fmtValue(v, 3)} ${unit}`;
}

function peakRms(peak: number | null, rms: number | null, unit: string): string {
  if (peak == null && rms == null) return NOT_MEASURED;
  return `${amount(peak, unit)} peak, ${amount(rms, unit)} RMS`;
}

function settleText(p: PassMetrics): string {
  if (p.settled === false) return 'Did not settle';
  return amount(p.settleS, 's');
}

function sameGains(a: Record<string, number>, b: Record<string, number>, keys: readonly string[]): boolean {
  return keys.length > 0 && keys.every((k) => typeof a[k] === 'number' && typeof b[k] === 'number' && Math.abs(a[k] - b[k]) <= 1e-9 * Math.max(1, Math.abs(b[k])));
}

export function GainHistory({
  follower,
  drive,
  typedGains,
  testActive,
  onRestore,
}: {
  follower: FeedbackFollower;
  drive: DriveKind;
  /** The gains in the card's fields now. */
  typedGains: Record<string, number>;
  testActive: boolean;
  /** Puts a set back in the card's gain fields. */
  onRestore(gains: Record<string, number>): void;
}) {
  const runs = useDrivePage((s) => s.runs);
  const refine = useDrivePage((s) => s.refine);
  const id = useId();
  const bounds = useMemo(() => feedbackBounds(follower, drive), [follower, drive]);
  const labels = useMemo(() => new Map(bounds.map((b) => [b.key, b.label])), [bounds]);
  const trials = useMemo(() => feedbackTrials(runs, follower), [runs, follower]);
  const scored = trials.filter((t) => t.score != null);
  const step = useMemo(() => (refine ? refineStep(trials, bounds, { startAfterId: refine.startAfterId }) : null), [refine, trials, bounds]);
  const bestId = step ? step.bestId : scored.length ? scored.reduce((a, t) => ((t.score as number) < (a.score as number) ? t : a)).id : null;
  const keys = bounds.map((b) => b.key);

  // `what` is plural ("The gains of trial 2", "The proposed gains"); `back` says whether the set ran before.
  const restore = (gains: Record<string, number>, what: string, back = true) => {
    onRestore(gains);
    notify(`${what} are ${back ? 'back ' : ''}in the gain fields. Start the run from the safety column to try them.`, 'ok', { timeoutMs: 3500 });
  };

  return (
    <section className="dt-gh" aria-labelledby={`${id}-t`} data-gain-history>
      <h4 id={`${id}-t`} className="dt-sub-title">
        Gain history
      </h4>
      {trials.length === 0 ? (
        <p className="dt-small-note">Each Feedback tuning run is kept here with its gains and how each pass went, so you can compare them and put a set back.</p>
      ) : (
        <ol className="dt-gh-list">
          {[...trials].reverse().map((t, i) => (
            <TrialItem
              key={t.id}
              trial={t}
              n={trials.length - i}
              open={i === 0}
              best={t.id === bestId}
              labels={labels}
              testActive={testActive}
              onRestore={() => restore(t.gains, `The gains of trial ${trials.length - i}`)}
            />
          ))}
        </ol>
      )}
      <RefinePanel
        step={step}
        bounds={bounds}
        scoredCount={scored.length}
        lastId={trials.length ? trials[trials.length - 1].id : null}
        inFields={step?.kind === 'propose' && sameGains(typedGains, step.gains, keys)}
        testActive={testActive}
        onUse={(g) => restore(g, 'The proposed gains', false)}
        onRestoreBest={(g) => restore(g, 'The best gains')}
      />
    </section>
  );
}

function TrialItem({
  trial,
  n,
  open,
  best,
  labels,
  testActive,
  onRestore,
}: {
  trial: FeedbackTrial;
  n: number;
  open: boolean;
  best: boolean;
  labels: Map<string, string>;
  testActive: boolean;
  onRestore(): void;
}) {
  const gains = Object.entries(trial.gains);
  const score = trial.score == null ? 'no score' : `score ${fmtValue(trial.score, 3)}`;
  return (
    <li className="dt-gh-item" data-gain-trial={n}>
      <details open={open}>
        <summary className="dt-gh-summary">
          <span className="dt-gh-name">Trial {n}</span>
          <span className="dt-small-note">
            {new Date(trial.time).toLocaleTimeString()}, {trial.passes.length === 1 ? '1 pass' : `${trial.passes.length} passes`}, {score}
          </span>
          {best && (
            <span className="badge ok">
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={12} />
              Best so far
            </span>
          )}
        </summary>
        <div className="dt-gh-body">
          {gains.length ? (
            <dl className="dt-gh-gains">
              {gains.map(([k, v]) => (
                <div key={k}>
                  <dt>{labels.get(k) ?? k}</dt>
                  <dd className="mono">{fmtValue(v, 4)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="dt-small-note">This run did not say which gains it used.</p>
          )}
          {trial.passes.length > 0 ? (
            <div className="table-box dt-table-box">
              <table className="table dt-table dt-table-stack dt-gh-table">
                <thead>
                  <tr>
                    <th scope="col">Pass</th>
                    <th scope="col">Overshoot</th>
                    <th scope="col">Settling</th>
                    <th scope="col">Cross-track</th>
                    <th scope="col">Heading</th>
                    <th scope="col">Along-track</th>
                  </tr>
                </thead>
                <tbody>
                  {trial.passes.map((p) => (
                    <tr key={p.pass}>
                      <td>{p.direction ? `Pass ${p.pass} (${p.direction})` : `Pass ${p.pass}`}</td>
                      <td className="mono" data-label="Overshoot">
                        {amount(p.overshootIn, 'in')}
                      </td>
                      <td className="mono" data-label="Settling">
                        {settleText(p)}
                      </td>
                      <td className="mono" data-label="Cross-track">
                        {peakRms(p.peakCrossIn, p.rmsCrossIn, 'in')}
                      </td>
                      <td className="mono" data-label="Heading">
                        {peakRms(p.peakHeadingDeg, p.rmsHeadingDeg, '°')}
                      </td>
                      <td className="mono" data-label="Along-track">
                        {peakRms(p.peakAlongIn, p.rmsAlongIn, 'in')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="dt-small-note">No pass finished in this run.</p>
          )}
          <div className="dt-actions">
            <button type="button" className="btn small ghost" disabled={testActive || !gains.length} onClick={onRestore} aria-label={`Restore these gains, trial ${n}`} data-gain-restore>
              <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
              Restore these gains
            </button>
          </div>
        </div>
      </details>
    </li>
  );
}

function RefinePanel({
  step,
  bounds,
  scoredCount,
  lastId,
  inFields,
  testActive,
  onUse,
  onRestoreBest,
}: {
  step: ReturnType<typeof refineStep> | null;
  bounds: ReturnType<typeof feedbackBounds>;
  scoredCount: number;
  lastId: number | null;
  inFields: boolean;
  testActive: boolean;
  onUse(gains: Record<string, number>): void;
  onRestoreBest(gains: Record<string, number>): void;
}) {
  const boundsLine = bounds.map((b) => `${b.label} ${boundText(b)}`).join('; ');
  return (
    <div className="dt-gh-refine" data-refine={step ? step.kind : 'off'}>
      <h5 className="dt-gh-refine-title">Refine (optional)</h5>
      {!step ? (
        <>
          <p className="dt-small-note">
            Kinetic can suggest the next gains to try, changing one gain per trial to lower overshoot plus settling time. It stays inside these bounds: {boundsLine}. It stops when no change helps or after {REFINE_TRIAL_CAP} trials.
          </p>
          {scoredCount < 2 && <p className="dt-small-note">Run Feedback tuning at least twice to start it.</p>}
          <div className="dt-actions">
            <button type="button" className="btn small" disabled={testActive || scoredCount < 2 || lastId == null} onClick={() => lastId != null && drivePage.startRefine(lastId)} data-refine-start>
              <LineIcon className="dt-ic" d={LINE_ICONS.sliders} size={14} />
              Start refining
            </button>
          </div>
        </>
      ) : step.kind === 'propose' ? (
        <>
          <p className="dt-inline-note" data-refine-proposal>
            <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
            {step.text}
          </p>
          <p className="dt-small-note">
            {step.used === 1 ? '1 refine trial run' : `${step.used} refine trials run`}, {step.left === 1 ? '1 left' : `${step.left} left`}. Best score so far {fmtValue(step.bestScore, 3)} (overshoot in inches plus settling time in seconds, averaged over the passes).
          </p>
          {inFields && (
            <p className="dt-inline-note" data-refine-ready>
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              The proposed gains are in the gain fields: start the run from the safety column.
            </p>
          )}
          <div className="dt-actions">
            <button type="button" className="btn small primary" disabled={testActive || inFields} onClick={() => onUse(step.gains)} data-refine-use>
              <LineIcon className="dt-ic" d={LINE_ICONS.pencil} size={14} />
              Use the proposed gains
            </button>
            <button type="button" className="btn small ghost" disabled={testActive} onClick={() => drivePage.stopRefine()} data-refine-stop-button>
              <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={14} />
              Stop refining
            </button>
          </div>
        </>
      ) : (
        <>
          <p className={`dt-inline-note ${step.reason === 'needTrials' || step.reason === 'noGains' ? 'dt-note-warn' : ''}`} data-refine-stop={step.reason}>
            <LineIcon className="dt-ic" d={step.reason === 'needTrials' || step.reason === 'noGains' ? LINE_ICONS.warn : LINE_ICONS.check} size={14} />
            {step.text}
          </p>
          <div className="dt-actions">
            {step.bestGains && (
              <button type="button" className="btn small" disabled={testActive} onClick={() => onRestoreBest(step.bestGains as Record<string, number>)}>
                <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
                Restore the best set
              </button>
            )}
            <button type="button" className="btn small ghost" disabled={testActive} onClick={() => drivePage.stopRefine()} data-refine-stop-button>
              <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={14} />
              {step.reason === 'needTrials' || step.reason === 'noGains' ? 'Stop refining' : 'Close the refine'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
