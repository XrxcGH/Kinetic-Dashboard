// Drive Tuning: the Road Runner import panel.  For the "Road Runner 1.0" profile
// (rr1) only, and only when the student opens it from Run tests: Kinetic's own tests stay the default path (ImportOffer
// in RunStep.tsx).  For teams who ran Road Runner's own ramp loggers:
//
//   - pick the kind (forward, lateral, or angular ramp), then Fetch from the robot (the desktop app, through
//     native.rrTuning.fetch(host, kind), electron/ipc/rrTuning.ts) or Open a file.  The fetch's port and route come from
//     Road Runner's docs (not yet checked on a robot), so it fails soft: its sentence ("Download the file from the robot's /tuning
//     page and open it here.") shows with Open a file.  A plain browser shows the same sentence and the file picker.
//   - every plot and fit on one screen: the forward ramp's kS and kV, the lateral ramp's lateralInPerTick, and the angular
//     ramp's drive-encoder or dead-wheel analysis (a choice when the file holds both groups), with kS and kV carried from
//     the forward ramp (or earlier results) into the lateral and dead-wheel fits; box select, E, and I on every scatter.
//   - Apply: the values join the accepted values the way a Kinetic run's do (pageStore accept), then the Apply step opens.
//
// Safety: competition mode fetches nothing (opening a file is local).  The audit lays out each state through
// importAuditSeed.dev.ts (a preview: nothing is sent).  The model is importModel.ts (pure; tests/drive/importPanel.test.mjs).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { RrTuningKind } from '@shared/ipc';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { openTextFile } from '../../lib/files';
import { isElectron, native } from '../../lib/ipc';
import { errorText } from '../../lib/text';
import { RC_CONSOLE_PORT } from '../../robot/link';
import { robotEndpointAt } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { ScatterFit } from '../../tuning/ScatterFit';
import type { RrAngularRampFile, RrForwardRampFile, RrLateralRampFile } from '../../tuning/drive/rrImport';
import type { TestAnalysis } from './analysisTypes';
import { fmtValue } from './analysisHelpers';
import { changeText, targetKey, valueText } from './applyModel';
import { knownFromCode, useTargets } from './driveData';
import {
  acceptedText,
  ANGULAR_GROUP_HINT,
  ANGULAR_GROUP_LABEL,
  angularAnalysis,
  angularExclude,
  angularGroupFor,
  angularGroupsOf,
  angularPlots,
  carriedFeedforward,
  carriedText,
  fitAngular,
  fitForward,
  fitLateral,
  fitReason,
  forwardAnalysis,
  forwardPlot,
  IMPORT_COMPETITION,
  IMPORT_FETCH_FALLBACK,
  IMPORT_INITIAL,
  IMPORT_KA_NOTE,
  IMPORT_KIND_HINT,
  IMPORT_KIND_LABEL,
  IMPORT_KINDS,
  IMPORT_TEST,
  importAnalyses,
  importExclude,
  importFetched,
  importOpened,
  importPickKind,
  importRemove,
  lateralAnalysis,
  lateralPlot,
  type AngularGroup,
  type ImportPlot,
  type ImportState,
} from './importModel';
import { drivePage, useDrivePage } from './pageStore';
import type { DriveGate } from './pageState';
import { requiredVariants } from './testPlan';

// ------------------------------------------------------------------------------------------------ store

export interface ImportStore extends ImportState {
  /** The panel replaces Run tests (rr1 only). */
  open: boolean;
  /** A dev-only audit layout: drawn as the desktop app, and nothing is sent. */
  preview: boolean;
  busy: 'fetch' | null;
  /** The robot address typed here (the robot store's host by default). */
  host: string | null;
}

const STORE_INITIAL: ImportStore = { ...IMPORT_INITIAL, open: false, preview: false, busy: null, host: null };

export const useImport = create<ImportStore>(() => STORE_INITIAL);

export const importPanel = {
  setOpen(open: boolean): void {
    useImport.setState({ open });
  },
  /** One model step (importModel.ts) on the store. */
  apply(step: (s: ImportState) => ImportState): void {
    useImport.setState((s) => {
      const next = step(s);
      return next === s ? {} : next;
    });
  },
  /** The audit seed's layout (importAuditSeed.dev.ts); null clears it. */
  preview(patch: Partial<ImportStore> | null): void {
    useImport.setState(patch ? { ...STORE_INITIAL, preview: true, open: true, ...patch } : STORE_INITIAL);
  },
};

// ------------------------------------------------------------------------------------------------ offer (Run tests)

/** Set by the panel's Back button: the offer that mounts next takes focus (its button opened the panel). */
let focusOfferNext = false;

/** The offer at the top of Run tests (rr1 only): Kinetic's own ramps stay the default path. */
export function ImportOffer({ testActive }: { testActive: boolean }) {
  const titleId = useId();
  // Back to Kinetic's tests: focus returns to the button that opened the panel.
  const openRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusOfferNext) return;
    focusOfferNext = false;
    openRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <aside className="dt-import-offer" aria-labelledby={titleId} data-import-offer>
      <LineIcon className="dt-ic" d={LINE_ICONS.download} size={18} />
      <div className="dt-import-offer-text">
        <h3 id={titleId} className="dt-sub-title">
          Road Runner’s own ramp files
        </h3>
        <p className="dt-small-note">
          Ran Road Runner’s ramp loggers already? Kinetic can read their files (forward, lateral, and angular ramps), fit them on one screen, and bring the values to Apply.
        </p>
        {testActive && (
          <p id={`${titleId}-busy`} className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            Stop the running test first.
          </p>
        )}
      </div>
      <button ref={openRef} type="button" className="btn small" disabled={testActive} onClick={() => importPanel.setOpen(true)} data-import-open aria-describedby={testActive ? `${titleId}-busy` : undefined}>
        <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
        Import Road Runner files
      </button>
    </aside>
  );
}

// ------------------------------------------------------------------------------------------------ the panel

/** A stable reference while the value's content is the same (so memoized fits keep their points). */
function useStable<T>(value: T, key: string): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => value, [key]);
}

export function ImportPanel({ gate, testActive }: { gate: DriveGate; testActive: boolean }) {
  const s = useImport();
  const robotHost = useRobot((r) => r.host);
  const competitionSetting = useRobot((r) => robotRequestsBlocked(r));
  const competition = gate.kind === 'competition' || competitionSetting;
  const desktop = isElectron || s.preview;
  const profile = useDrivePage((p) => p.profile);
  const setup = useDrivePage((p) => p.setup);
  const codeValues = useDrivePage((p) => p.codeValues);
  const projectJson = useDrivePage((p) => p.project?.projectJson ?? null);
  const canon = useDrivePage((p) => p.canon);
  const targets = useTargets();
  const localizer = setup?.localizer ?? null;
  const drive = setup?.drive ?? 'mecanum';
  const host = s.host ?? robotHost;
  const [note, setNote] = useState<string | null>(null);

  // Focus moves to the panel's title when it opens (the offer's button that opened it is gone), except in the audit's
  // preview, so a keyboard or screen-reader user lands at the top of what replaced Run tests.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!useImport.getState().preview) titleRef.current?.focus({ preventScroll: true });
  }, []);
  const close = () => {
    focusOfferNext = true;
    importPanel.setOpen(false);
  };

  // Known values (the code and this session's accepted results): inPerTick, and kS and kV to carry.
  const knownRaw = { ...knownFromCode(profile, targets, codeValues, projectJson), ...canon };
  const known = useStable(knownRaw, JSON.stringify(knownRaw));
  const inPerTick = known.inPerTick;

  // Each stage memoized on its own inputs: the base fits (no exclusions) give the plotted points, which stay put while
  // the student excludes some; the fits with the exclusions give the values.
  const fwdFile = s.files['forward-ramp']?.file as RrForwardRampFile | undefined;
  const latFile = s.files['lateral-ramp']?.file as RrLateralRampFile | undefined;
  const angFile = s.files['angular-ramp']?.file as RrAngularRampFile | undefined;
  const forwardBase = useMemo(() => (fwdFile ? fitForward(fwdFile) : null), [fwdFile]);
  const forward = useMemo(() => (fwdFile ? fitForward(fwdFile, s.exclude.forward) : null), [fwdFile, s.exclude.forward]);
  const ffNow = carriedFeedforward(forward, known);
  const ff = useStable(ffNow, ffNow ? `${ffNow.kS}|${ffNow.kV}|${ffNow.from}` : '');
  const lateralBase = useMemo(() => (latFile ? fitLateral(latFile, ff, inPerTick) : null), [latFile, ff, inPerTick]);
  const lateral = useMemo(() => (latFile ? fitLateral(latFile, ff, inPerTick, s.exclude.lateral) : null), [latFile, ff, inPerTick, s.exclude.lateral]);
  const groups = angularGroupsOf(angFile);
  const group = angularGroupFor(angFile, s.angularGroup, localizer);
  const angularBase = useMemo(() => (angFile && group ? fitAngular(angFile, group, ff) : null), [angFile, group, ff]);
  const angular = useMemo(() => (angFile && group ? fitAngular(angFile, group, ff, angularExclude({ exclude: s.exclude })) : null), [angFile, group, ff, s.exclude]);

  const ctx = { localizer, inPerTick };
  const forwardA = forwardAnalysis(forward, ctx);
  const lateralA = lateralAnalysis(lateral);
  const angularA = angularAnalysis(angular, ctx);
  const analyses = importAnalyses({ forward: forwardA, lateral: lateralA, angular: angularA });
  const count = analyses.reduce((n, a) => n + a.values.length, 0);

  const fetchBlocked = !desktop ? IMPORT_FETCH_FALLBACK : competition ? IMPORT_COMPETITION : null;
  const fetchFile = async () => {
    if (fetchBlocked || s.preview || !host.trim()) return;
    const asked = s.kind;
    useImport.setState({ busy: 'fetch' });
    let result: unknown = null;
    try {
      // Road Runner serves its files on the RC console port; the robot address goes through the route (its USB forward).
      const ep = robotEndpointAt(host, RC_CONSOLE_PORT);
      result = await native.rrTuning.fetch(ep.host, asked, ep.port);
    } catch {
      result = null;
    }
    importPanel.apply((st) => importFetched(st, asked, result));
    useImport.setState({ busy: null });
  };
  const openFile = async () => {
    const kind = s.kind;
    try {
      const f = await openTextFile([{ name: 'Road Runner log', extensions: ['json'] }]);
      if (f) importPanel.apply((st) => importOpened(st, kind, f.name, f.text));
    } catch (e) {
      useImport.setState({ error: `Kinetic could not open the file: ${errorText(e)}` });
    }
  };
  const apply = () => {
    for (const a of analyses) drivePage.accept(a, 'default', requiredVariants(a.test, 'rr1', drive), testActive);
    useImport.setState({ accepted: true });
    notify(acceptedText(analyses), 'ok', { timeoutMs: 2500 });
    const reason = drivePage.goTo('apply', testActive);
    setNote(reason);
    if (!reason) importPanel.setOpen(false);
  };
  const onExclude = (plot: string, mask: boolean[]) => importPanel.apply((st) => importExclude(st, plot, mask));
  const sentence = s.fetchFailed ?? (!desktop ? IMPORT_FETCH_FALLBACK : null);
  const needsCarried = !!latFile || (!!angFile && group === 'deadWheels');

  return (
    <div className="dt-step-body dt-import fade-in" data-step-body="import">
      <div className="dt-import-head">
        <h2 ref={titleRef} className="dt-body-title" tabIndex={-1}>
          Road Runner import
        </h2>
        <button type="button" className="btn small ghost" onClick={close} data-import-close>
          <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
          Back to Kinetic’s tests
        </button>
      </div>
      <p className="dt-body-hint">
        Reads the files Road Runner’s ForwardRampLogger, LateralRampLogger, and AngularRampLogger save, fits each one the way Road Runner’s tuning page does, and brings the values to Apply.
      </p>

      <section className="dt-card dt-import-source" aria-labelledby="dt-import-source" data-import-source>
        <h3 id="dt-import-source" className="dt-card-title">
          Ramp file
        </h3>
        <fieldset className="dt-import-kinds">
          <legend className="dt-legend">Which logger wrote it</legend>
          {IMPORT_KINDS.map((k) => {
            const loaded = s.files[k];
            return (
              <label key={k} className="dt-checkline" data-import-kind={k}>
                <input type="radio" name="dt-import-kind" value={k} checked={s.kind === k} onChange={() => importPanel.apply((st) => importPickKind(st, k))} />
                <span>
                  <span className="dt-value-label">{IMPORT_KIND_LABEL[k]}</span>
                  <span className="dt-estimator">{IMPORT_KIND_HINT[k]}</span>
                  <span className="dt-inline-note">
                    <LineIcon className="dt-ic" d={loaded ? LINE_ICONS.check : LINE_ICONS.info} size={12} />
                    {loaded ? `Loaded: ${loaded.name} (${loaded.source === 'robot' ? 'from the robot' : 'opened file'})` : 'Not loaded'}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
        {desktop && (
          <div className="dt-import-host">
            <label className="dt-field">
              <span>Robot address</span>
              <input className="input small" value={host} onChange={(e) => useImport.setState({ host: e.target.value })} spellCheck={false} disabled={competition} />
            </label>
            <button type="button" className="btn small" onClick={() => void fetchFile()} disabled={!!fetchBlocked || s.busy === 'fetch' || !host.trim()} data-import-fetch>
              <LineIcon className="dt-ic" d={LINE_ICONS.download} size={14} />
              {s.busy === 'fetch' ? 'Fetching…' : `Fetch the ${IMPORT_KIND_LABEL[s.kind].toLowerCase()} from the robot`}
            </button>
          </div>
        )}
        {competition && (
          <p className="dt-inline-note dt-note-block" role="status" data-import-blocked="competition">
            <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={14} />
            {IMPORT_COMPETITION}
          </p>
        )}
        {sentence && (
          <p className="dt-inline-note" role={s.fetchFailed ? 'alert' : 'status'} data-import-fallback={s.fetchFailed ? 'failed' : 'browser'}>
            <LineIcon className="dt-ic" d={s.fetchFailed ? LINE_ICONS.warn : LINE_ICONS.info} size={14} />
            {sentence}
          </p>
        )}
        {s.error && (
          <p className="dt-import-error" role="alert" data-import-error>
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
            <span>{s.error}</span>
          </p>
        )}
        <div className="dt-actions">
          <button type="button" className={`btn small ${sentence ? 'primary' : ''}`} onClick={() => void openFile()} data-import-open-file>
            <LineIcon className="dt-ic" d={LINE_ICONS.folder} size={14} />
            Open a file
          </button>
        </div>
      </section>

      {needsCarried && (
        <p className={`dt-check dt-check-${ff ? 'ok' : 'warn'} dt-import-carried`} data-import-carried>
          <LineIcon className="dt-ic" d={ff ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
          <span>{carriedText(ff)}</span>
        </p>
      )}

      {fwdFile && (
        <KindSection kind="forward-ramp" analysis={forwardA} reason={fitReason('forward-ramp', forward)} plots={[forwardPlot(forwardBase)]} onExclude={onExclude} extraNotes={[IMPORT_KA_NOTE]} />
      )}
      {latFile && <KindSection kind="lateral-ramp" analysis={lateralA} reason={fitReason('lateral-ramp', lateral)} plots={[lateralPlot(lateralBase)]} onExclude={onExclude} extraNotes={lateralBase && lateralBase.x.length ? [LATERAL_PLATEAU] : []} />}
      {angFile && (
        <KindSection kind="angular-ramp" analysis={angularA} reason={fitReason('angular-ramp', angular)} plots={angularPlots(angularBase, localizer)} onExclude={onExclude}>
          {groups.length > 1 && (
            <fieldset className="dt-import-groups" data-import-group>
              <legend className="dt-legend">This file has both encoder groups: which one does your localizer use?</legend>
              {groups.map((g: AngularGroup) => (
                <label key={g} className="dt-checkline">
                  <input type="radio" name="dt-import-group" value={g} checked={group === g} onChange={() => useImport.setState({ angularGroup: g, accepted: false })} />
                  <span>
                    <span className="dt-value-label">{ANGULAR_GROUP_LABEL[g]}</span>
                    <span className="dt-estimator">{ANGULAR_GROUP_HINT[g]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </KindSection>
      )}

      {(fwdFile || latFile || angFile) && (
        <div className="dt-actions">
          <button type="button" className="btn small primary" onClick={apply} disabled={!count || s.accepted || testActive} data-import-apply>
            <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
            {s.accepted ? 'Accepted' : count ? `Apply ${count === 1 ? 'one value' : `${count} values`}` : 'Nothing to apply yet'}
          </button>
          {note && (
            <span className="dt-inline-note dt-note-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
              {note}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const LATERAL_PLATEAU =
  "Points from before the robot started to strafe sit at zero commanded speed. Road Runner's docs suggest leaving them out: drag a box around them on the scatter and press E.";

// ------------------------------------------------------------------------------------------------ one kind

function KindSection({
  kind,
  analysis,
  reason,
  plots,
  onExclude,
  extraNotes = [],
  children,
}: {
  kind: RrTuningKind;
  analysis: TestAnalysis | null;
  reason: string | null;
  plots: (ImportPlot | null)[];
  onExclude(plot: string, mask: boolean[]): void;
  extraNotes?: string[];
  children?: React.ReactNode;
}) {
  const entry = useImport((s) => s.files[kind]);
  const id = useId();
  if (!entry) return null;
  const shown = plots.filter((p): p is ImportPlot => !!p);
  const notes = [...entry.file.notes, ...(analysis?.notes ?? []), ...extraNotes];
  return (
    <section className="dt-result dt-import-kind" aria-labelledby={`${id}-t`} data-import-section={kind}>
      <header className="dt-result-head">
        <LineIcon className="dt-ic" d={analysis ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
        <h3 id={`${id}-t`} className="dt-result-title">
          {IMPORT_KIND_LABEL[kind]}
        </h3>
        <span className="dt-small-note dt-import-file">{entry.name}</span>
        <button type="button" className="btn small ghost" onClick={() => importPanel.apply((st) => importRemove(st, kind))} aria-label={`Remove the ${IMPORT_KIND_LABEL[kind].toLowerCase()} file`}>
          <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
          Remove
        </button>
      </header>
      {children}
      {reason && (
        <p className="dt-inline-note dt-note-warn" data-import-reason>
          <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
          {reason}
        </p>
      )}
      {analysis && <ValuesTable analysis={analysis} />}
      {analysis && analysis.warnings.length > 0 && (
        <ul className="dt-checks">
          {analysis.warnings.map((w) => (
            <li key={w} className="dt-check dt-check-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <ul className="dt-checks">
          {notes.map((n) => (
            <li key={n} className="dt-check dt-check-unknown">
              <LineIcon className="dt-ic" d={LINE_ICONS.info} size={16} />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}
      {shown.length > 0 && (
        <div className="dt-import-plots">
          {shown.map((p) => (
            <figure key={p.id} className="dt-import-plot" data-import-plot={p.id}>
              <figcaption className="dt-sub-title">{p.title}</figcaption>
              <div className="dt-scatter">
                <ScatterFit x={p.x} y={p.y} xLabel={p.xLabel} yLabel={p.yLabel} model={p.model} slopeLabel={p.slopeLabel} interceptLabel={p.interceptLabel} onFit={(_fit, mask) => onExclude(p.id, mask)} />
              </div>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}

function ValuesTable({ analysis }: { analysis: TestAnalysis }) {
  const targets = useTargets();
  const codeValues = useDrivePage((s) => s.codeValues);
  const accepted = useDrivePage((s) => s.acceptedValues);
  const before = (key: string): unknown => {
    const t = targets.find((x) => targetKey(x) === key);
    const code = t ? codeValues[t.id] : undefined;
    return code !== undefined ? code : accepted[key]?.value;
  };
  return (
    <div className="table-box dt-table-box">
      <table className="table dt-table dt-table-stack" aria-label={`${IMPORT_KIND_LABEL[kindOf(analysis)]} values`}>
        <thead>
          <tr>
            <th scope="col">Value</th>
            <th scope="col">Fitted</th>
            <th scope="col">Before</th>
            <th scope="col">Change</th>
            <th scope="col">Confidence</th>
          </tr>
        </thead>
        <tbody>
          {analysis.values.map((v) => {
            const prev = before(v.key);
            const conf = [v.r2 != null && Number.isFinite(v.r2) ? `R² ${v.r2.toFixed(3)}` : '', v.n != null ? `n ${v.n}` : ''].filter(Boolean).join(', ');
            return (
              <tr key={v.key} data-import-value={v.key}>
                <td>
                  <span className="dt-value-label">{v.label}</span>
                  <span className="dt-estimator">{v.estimator}</span>
                </td>
                <td className="mono" data-label="Fitted">
                  {fmtValue(v.value)} <span className="dt-units">{v.units}</span>
                  {v.inches && <span className="dt-estimator">{v.inches}</span>}
                </td>
                <td className="mono" data-label="Before">
                  {valueText(prev)}
                </td>
                <td data-label="Change">{changeText(prev, v.value)}</td>
                <td data-label="Confidence">{conf || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function kindOf(a: TestAnalysis): RrTuningKind {
  return (Object.keys(IMPORT_TEST) as RrTuningKind[]).find((k) => IMPORT_TEST[k] === a.test) ?? 'forward-ramp';
}
