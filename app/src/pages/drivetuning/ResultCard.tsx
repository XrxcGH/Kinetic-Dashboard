// The result of a test's last run on Run tests, and its accept.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { saveTextFile } from '../../lib/files';
import { errorText } from '../../lib/text';
import { ScatterFit } from '../../tuning/ScatterFit';
import { useRunSettings } from '../../tuning/runSettings';
import { TEST_LABELS, type GatedStep } from '../../tuning/drive/order';
import type { TestAnalysis } from './analysisTypes';
import { catalogCheckText, fmtPct } from './analysisHelpers';
import { BRAKE_ROOM_HINT } from './analyzeMotion';
import { analyzeRun, samplesCsv } from './analyze';
import { changeText, targetKey, valueText } from './applyModel';
import { analyzeContext, useTargets } from './driveData';
import { LiveGraph, sampleSeries } from './LiveGraph';
import { drivePage, useDrivePage, type RunRecord } from './pageStore';
import { TEST_INFO, variantsFor } from './testPlan';
import {
  AUTO_ACCEPT_FRESH_MS,
  AUTO_ACCEPT_SETTLE_MS,
  autoAccepts,
  BACK_TO_TAPE,
  endsAwayFromStart,
  hasWalkUpCap,
  isShortPush,
  pushLaneIn,
  pushMovedIn,
  runFinished,
  shortPushText,
  soloKind,
  usesTape,
} from './soloPlan';
import { verdictFor } from './verdict';
import { useTeamTuner } from './teamTuner';
import { numOrUndef } from '../../lib/num';

function sameMask(a: readonly boolean[] | undefined, b: readonly boolean[] | undefined): boolean {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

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

/**
 * A run's result: the verdict line, then MEASURED, BEFORE, and CHANGE; the fit details, the notes, the scatter, and the
 * graph under Details.  A finished, unflagged powered result is accepted by itself with Undo; a flagged one asks
 * "Accept anyway"; a hand result is never accepted by itself and shows "Pushed to (in)" beside its Accept, so the tape
 * value is confirmed where it is used.  A short push asks to push again.  After an accept, "Next" selects the
 * next test (it never starts it).
 */
export function ResultCard({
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
  const tuner = useTeamTuner(); // the team's Pedro tuner copy picks the Foresight α values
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
  const lane = pushLaneIn(record.test);
  const moved = lane != null ? pushMovedIn(record.run.values, record.run.columns, record.run.rows) : null;
  const shortPush = lane != null && moved != null && isShortPush(moved, lane);
  const verdict = verdictFor(a, finished, shortPush ? shortPushText(moved, lane) : null);
  // The verdict line already says the first warning when it is the reason for "Check it".
  const listedWarnings = a.warnings.filter((w) => verdict.text !== `Check it: ${w}`);
  const cap = (record.params.limits as { powerCap?: unknown } | undefined)?.powerCap;
  const capped = hasWalkUpCap(record.test, record.variant) && typeof cap === 'number' && cap < 1;
  const handled = state.autoHandled.includes(record.id);
  const undoable = !!state.autoUndo[record.id] && (accepted || markedDone);
  // "Require holding the button" keeps today's manual Accept (no automatic accept with Undo).
  const holdMode = useRunSettings().requireHold;

  // The automatic accept: decided once per run, after the result settles (late sample chunks), for a fresh run only.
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
  // FF_CHECK's label only where its profile offers the turn too (Kinetic), so other profiles show no variant name.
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
      {/* with a result, the verdict line above says it */}
      {!a.ok && shortPush && (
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
