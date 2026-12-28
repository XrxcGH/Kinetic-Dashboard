// Import from PathPlanner and Choreo: the dialog files/importFiles.ts opens for
// PathPlanner and Choreo files.  First the source field (its size and the corner its origin sits on; the project's frame
// and field size are used for the result), then what each file becomes with its report (converted, approximated, and
// dropped), then Import, which adds the files to the editor unsaved and changes the project in one undoable edit.
// Choreo trajectories come in "Sampled, read-only" or "Re-fit to editable anchors", chosen on the report step with the
// largest distance from Choreo's samples shown.  Nothing changes before Import.
//
// Export for PathPlanner (ExportHost below): the same field questions plus which files to write (robot
// settings, paths, and the no-go areas as a navgrid), then each file's report, then a folder; files/exportFiles.ts asks before it
// replaces a file that is already there.  Import and export share the session's field answers.
import { useMemo, useState, type ReactNode } from 'react';
import { Modal } from '../../components/Modal';
import { isElectron } from '../../lib/ipc';
import { applyImport, closeImport, importPlan, useImportRequest } from '../files/importFiles';
import { closePathPlannerExport, pathPlannerExportPlan, useExportRequest, writePathPlannerExport } from '../files/exportFiles';
import { REFIT_TOLERANCE_IN } from '../interop/choreo';
import type { ChoreoImportMode, ExportChoice, ImportFieldChoice, ImportFileOutcome, ImportKind, ImportSource } from '../interop/index';
import { importToolsLabel, needsFieldOptions } from '../interop/index';
import { IN_PER_M, PP_CORNER_TURN_DEG, type PPOriginCorner } from '../interop/pathplanner';
import { isSampledPath } from '../modelParse';
import { allPaths, useAutoBuilder } from '../store';
import { Msg, NumberField, Segmented, SwitchRow } from './controls';
import './panels.css';

/** The last field answers of this session, for import and export alike (the same PathPlanner field both ways). */
let lastChoice: ImportFieldChoice | null = null;

const CORNERS: { value: PPOriginCorner; label: string }[] = [
  { value: 'redFar', label: 'Red far' },
  { value: 'blueFar', label: 'Blue far' },
  { value: 'redAudience', label: 'Red audience' },
  { value: 'blueAudience', label: 'Blue audience' },
];

const KIND_WORDS: Partial<Record<ImportKind, string>> = {
  'pp-path': 'Path',
  'pp-auto': 'Auto',
  'pp-settings': 'Robot settings',
  'pp-navgrid': 'Navgrid',
  'choreo-project': 'Robot settings',
  'choreo-traj': 'Trajectory',
};

const CHOREO_MODES: { value: ChoreoImportMode; label: string }[] = [
  { value: 'sampled', label: 'Sampled, read-only' },
  { value: 'refit', label: 'Re-fit to editable anchors' },
];

/** A distance in inches: 3 decimals, or 4 below 0.01 in (so 0.0004 does not read as 0). */
const inches = (n: number) => `${Math.round(n * 10 ** (n > 0 && n < 0.01 ? 4 : 3)) / 10 ** (n > 0 && n < 0.01 ? 4 : 3)} in`;

export function ImportHost() {
  const req = useImportRequest();
  if (!req.sources) return null;
  return <ImportDialog key={req.id} sources={req.sources} />;
}

function ImportDialog({ sources }: { sources: ImportSource[] }) {
  const projectSize = useAutoBuilder((s) => s.project.fieldSizeIn);
  const project = useAutoBuilder((s) => s.project);
  const files = useAutoBuilder((s) => s.files);
  const kinds = sources.map((s) => s.kind);
  const askField = needsFieldOptions(kinds);
  const tools = importToolsLabel(kinds);
  const hasTraj = kinds.includes('choreo-traj');
  const [stage, setStage] = useState<'field' | 'report'>(askField ? 'field' : 'report');
  const [choice, setChoice] = useState<ImportFieldChoice>(() => lastChoice ?? { sourceFieldSizeIn: projectSize, originCorner: 'redAudience', choreoMode: 'sampled' });
  // The plan follows the project and the file list (taken names), which the dialog does not change itself.
  const plan = useMemo(() => (stage === 'report' ? importPlan(sources, choice) : null), [stage, sources, choice, project, files]);

  const finish = () => {
    lastChoice = choice;
    if (applyImport(sources, choice)) closeImport();
  };

  return (
    <Modal
      title={`Import from ${tools}`}
      onClose={closeImport}
      width="min(760px, 94vw)"
      actions={
        stage === 'field' ? (
          <>
            <button type="button" className="btn" onClick={closeImport}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={() => setStage('report')}>
              Continue
            </button>
          </>
        ) : (
          <>
            {plan?.summary && <span className="hint ab-dialog-note">Imported files stay unsaved until you save.</span>}
            {askField && (
              <button type="button" className="btn" onClick={() => setStage('field')}>
                Back
              </button>
            )}
            <button type="button" className="btn" onClick={closeImport}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={!plan?.summary} onClick={finish}>
              Import
            </button>
          </>
        )
      }
    >
      <div className="ab-import" data-import-stage={stage}>
        {stage === 'field' ? (
          <FieldStep sources={sources} tools={tools} choice={choice} projectSize={projectSize} onChange={setChoice} />
        ) : (
          plan && (
            <>
              {hasTraj && <ChoreoModeChoice mode={choice.choreoMode ?? 'sampled'} deviationIn={plan.choreoMaxDeviationIn} onChange={(m) => setChoice({ ...choice, choreoMode: m })} />}
              <p className="ab-import-lead" role="status">
                {plan.summary ? `Kinetic will add ${plan.summary}.` : 'Nothing in these files can be imported.'}
                {plan.project && ' The project settings change in one step, so Undo brings them back.'}
              </p>
              {plan.notes.map((n, i) => (
                <Msg key={i} kind={n.level}>
                  {n.text}
                </Msg>
              ))}
              {plan.files.map((f, i) => (
                <FileReport key={`${i}:${f.fileName}`} f={f} />
              ))}
            </>
          )
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ field step

function FieldStep(p: { sources: ImportSource[]; tools: string; choice: ImportFieldChoice; projectSize: number; onChange(c: ImportFieldChoice): void }) {
  const { choice } = p;
  const navgrid = p.sources.some((s) => s.kind === 'pp-navgrid');
  const both = p.tools.includes(' and ');
  return (
    <>
      <p className="ab-import-lead">
        {both
          ? `${p.tools} measure positions in meters from one corner of their own field. Tell Kinetic how that field sits on this project's field, so the paths land in the right place.`
          : `${p.tools} measures positions in meters from one corner of its own field. Tell Kinetic how that field sits on this project's field, so the paths land in the right place.`}
      </p>
      <ul className="ab-import-files" aria-label="Files to import">
        {p.sources.map((s, i) => (
          <li key={`${i}:${s.fileName}`}>
            <span className="ab-import-name">{s.fileName}</span>
            <span className="ab-import-kind">{KIND_WORDS[s.kind] ?? 'Not imported'}</span>
          </li>
        ))}
      </ul>
      <FieldControls
        sizeLabel={both ? 'Source field size' : `${p.tools} field size`}
        cornerLabel={both ? 'Origin corner' : `${p.tools}'s origin corner`}
        value={choice}
        projectSize={p.projectSize}
        onChange={(v) => p.onChange({ ...choice, ...v })}
      >
        {navgrid && <Msg kind="info">A navgrid names its own field size, which is used for its no-go areas.</Msg>}
      </FieldControls>
    </>
  );
}

type FieldAnswers = Pick<ImportFieldChoice, 'sourceFieldSizeIn' | 'originCorner'>;

/** The source field's size and origin corner, with the corner diagram (import and export). */
function FieldControls(p: { sizeLabel: string; cornerLabel: string; value: FieldAnswers; projectSize: number; onChange(v: FieldAnswers): void; children?: ReactNode }) {
  const { value } = p;
  const meters = Math.round((value.sourceFieldSizeIn / IN_PER_M) * 1000) / 1000;
  return (
    <div className="ab-import-field">
      <div className="ab-import-controls">
        <NumberField
          label={p.sizeLabel}
          value={value.sourceFieldSizeIn}
          unit="in"
          min={1}
          max={2000}
          step={1}
          decimals={3}
          onChange={(v) => v !== null && p.onChange({ ...value, sourceFieldSizeIn: v })}
          hint={`${meters} m a side. This project's field is ${Math.round(p.projectSize * 1000) / 1000} in; a field of another size is lined up at the centers.`}
        />
        <Segmented<PPOriginCorner> label={p.cornerLabel} value={value.originCorner} options={CORNERS} columns={2} block onChange={(v) => p.onChange({ ...value, originCorner: v })} />
        <p className="hint">From the origin, x runs along the wall to the next corner counterclockwise, and y points into the field.</p>
        {p.children}
      </div>
      <CornerDiagram corner={value.originCorner} />
    </div>
  );
}

/** The project field from above, the audience at the bottom, with PathPlanner's origin and axes on the chosen corner. */
function CornerDiagram({ corner }: { corner: PPOriginCorner }) {
  const L = 22;
  const R = 118;
  const T = 14;
  const B = 110;
  const turn = PP_CORNER_TURN_DEG[corner];
  const q = Math.round(turn / 90) & 3;
  const c = [1, 0, -1, 0][q];
  const s = [0, 1, 0, -1][q];
  const ox = corner === 'redAudience' || corner === 'redFar' ? L : R;
  const oy = corner === 'redAudience' || corner === 'blueAudience' ? B : T;
  const len = 34;
  // field +x is right, +y is up (the SVG y runs down)
  const axis = (dx: number, dy: number, label: string) => {
    const x2 = ox + dx * len;
    const y2 = oy - dy * len;
    const hx = -dx * 6;
    const hy = dy * 6;
    // The axes run along the field's edges, so each label sits just inside the field beside its arrowhead.
    const inward = (-dy * ((L + R) / 2 - ox) + -dx * ((T + B) / 2 - oy) > 0 ? 1 : -1) * 11;
    return (
      <g className="ab-import-axis">
        <line x1={ox} y1={oy} x2={x2} y2={y2} />
        <path d={`M${x2 + hx - hy * 0.6} ${y2 + hy + hx * 0.6}L${x2} ${y2}L${x2 + hx + hy * 0.6} ${y2 + hy - hx * 0.6}`} />
        <text x={x2 - dx * 4 - dy * inward} y={y2 + dy * 4 - dx * inward + 4} textAnchor="middle">
          {label}
        </text>
      </g>
    );
  };
  return (
    <svg className="ab-import-diagram" viewBox="0 0 140 130" aria-hidden>
      <rect className="ab-import-fieldbox" x={L} y={T} width={R - L} height={B - T} />
      <text className="ab-import-side" x={(L + R) / 2} y={B + 14} textAnchor="middle">
        Audience
      </text>
      <text className="ab-import-side" x={L - 8} y={(T + B) / 2} textAnchor="middle" transform={`rotate(-90 ${L - 8} ${(T + B) / 2})`}>
        Red
      </text>
      <text className="ab-import-side" x={R + 8} y={(T + B) / 2} textAnchor="middle" transform={`rotate(90 ${R + 8} ${(T + B) / 2})`}>
        Blue
      </text>
      {axis(c, s, 'x')}
      {axis(-s, c, 'y')}
      <circle className="ab-import-origin" cx={ox} cy={oy} r={4.5} />
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ report step

/** How Choreo trajectories come in, with the largest distance from Choreo's samples for the chosen way. */
function ChoreoModeChoice(p: { mode: ChoreoImportMode; deviationIn: number | null; onChange(m: ChoreoImportMode): void }) {
  const what =
    p.mode === 'sampled'
      ? "Keeps Choreo's samples as locked waypoints, so the paths are read-only until you re-fit them in the Inspector."
      : `Fits the fewest waypoints that stay within ${inches(REFIT_TOLERANCE_IN)} of Choreo's samples, so you can edit the paths.`;
  return (
    <div className="ab-import-mode">
      <Segmented<ChoreoImportMode> label="Choreo trajectories" value={p.mode} options={CHOREO_MODES} columns={2} block onChange={p.onChange} />
      <p className="hint">
        {what}
        {p.deviationIn !== null && ` Largest distance from Choreo's samples: ${inches(p.deviationIn)}.`}
      </p>
    </div>
  );
}

function FileReport({ f, exporting }: { f: Pick<ImportFileOutcome, 'fileName' | 'target' | 'report' | 'notes' | 'error'>; exporting?: boolean }) {
  const { converted, approximated, dropped } = f.report;
  return (
    <section className="ab-import-file" aria-label={f.fileName}>
      <h3 className="ab-import-file-head">
        <span className="ab-import-name">{f.fileName}</span>
        <span className="ab-import-target">{f.error ? (exporting ? 'Not exported' : 'Not imported') : f.target}</span>
      </h3>
      {f.error && <Msg kind="error">{f.error}</Msg>}
      {f.notes.map((n, i) => (
        <Msg key={i} kind={n.level}>
          {n.text}
        </Msg>
      ))}
      {!f.error && (
        <>
          {approximated.length > 0 && <ReportList title="Approximated" lines={approximated} />}
          {dropped.length > 0 && <ReportList title="Dropped" lines={dropped} />}
          {approximated.length === 0 && dropped.length === 0 && <Msg kind="ok">Nothing was approximated or dropped.</Msg>}
          {converted.length > 0 && (
            <details className="ab-import-converted">
              <summary>Converted ({converted.length})</summary>
              <ul className="ab-import-lines">
                {converted.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function ReportList({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="ab-import-group">
      <h4 className="ab-import-group-head">
        {title} ({lines.length})
      </h4>
      <ul className="ab-import-lines">
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ export

export function ExportHost() {
  const req = useExportRequest();
  if (!req.open) return null;
  return <ExportDialog key={req.id} />;
}

function ExportDialog() {
  const project = useAutoBuilder((s) => s.project);
  const files = useAutoBuilder((s) => s.files);
  const paths = useMemo(() => Object.values(allPaths(useAutoBuilder.getState())), [files]);
  const sampled = paths.filter((p) => isSampledPath(p)).length;
  const areas = project.keepOut.filter((k) => k.enabled).length;
  const [stage, setStage] = useState<'field' | 'report'>('field');
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<ExportChoice>(() => ({
    sourceFieldSizeIn: lastChoice?.sourceFieldSizeIn ?? project.fieldSizeIn,
    originCorner: lastChoice?.originCorner ?? 'redAudience',
    settings: true,
    paths: paths.length > 0,
    navgrid: areas > 0,
  }));
  // The plan follows the project and the files (unsaved edits included), which the dialog does not change itself.
  const plan = useMemo(() => (stage === 'report' ? pathPlannerExportPlan(choice) : null), [stage, choice, project, files]);
  const anything = choice.settings || (choice.paths && paths.length > 0) || choice.navgrid;

  const remember = () => {
    lastChoice = { ...(lastChoice ?? { choreoMode: 'sampled' }), sourceFieldSizeIn: choice.sourceFieldSizeIn, originCorner: choice.originCorner };
  };
  const finish = async () => {
    remember();
    setBusy(true);
    const ok = await writePathPlannerExport(choice);
    setBusy(false);
    if (ok) closePathPlannerExport();
  };
  const pathHint =
    paths.length === 0
      ? 'This project has no paths yet.'
      : sampled
        ? `One file per path in paths/. ${sampled === 1 ? 'One read-only path' : `${sampled} read-only paths`} sampled from Choreo ${sampled === 1 ? 'is' : 'are'} not exported.`
        : 'One file per path in paths/.';

  return (
    <Modal
      title="Export for PathPlanner"
      onClose={closePathPlannerExport}
      width="min(760px, 94vw)"
      actions={
        stage === 'field' ? (
          <>
            <button type="button" className="btn" onClick={closePathPlannerExport}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={!anything} onClick={() => setStage('report')}>
              Continue
            </button>
          </>
        ) : (
          <>
            {!isElectron && <span className="hint ab-dialog-note">Writing a folder needs the Kinetic desktop app.</span>}
            <button type="button" className="btn" onClick={() => setStage('field')}>
              Back
            </button>
            <button type="button" className="btn" onClick={closePathPlannerExport}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={!plan?.summary || busy || !isElectron} onClick={() => void finish()}>
              Choose a folder…
            </button>
          </>
        )
      }
    >
      <div className="ab-import" data-export-stage={stage}>
        {stage === 'field' ? (
          <>
            <p className="ab-import-lead">
              Kinetic writes PathPlanner files from this project as it is in the editor, unsaved changes included. Autos stay in Kinetic: they are not
              exported.
            </p>
            <div className="ab-export-what" role="group" aria-label="Files to write">
              <SwitchRow label="Robot settings" hint="settings.json" checked={choice.settings} onChange={(v) => setChoice({ ...choice, settings: v })} />
              <SwitchRow
                label={`Paths (${paths.length})`}
                hint={pathHint}
                checked={choice.paths && paths.length > 0}
                disabled={paths.length === 0}
                onChange={(v) => setChoice({ ...choice, paths: v })}
              />
              <SwitchRow
                label={`No-go areas (${areas})`}
                hint={areas ? 'navgrid.json, each area grown by the robot\'s radius.' : 'navgrid.json. This project has no no-go areas, so the grid is all open.'}
                checked={choice.navgrid}
                onChange={(v) => setChoice({ ...choice, navgrid: v })}
              />
            </div>
            <FieldControls
              sizeLabel="PathPlanner field size"
              cornerLabel="PathPlanner's origin corner"
              value={choice}
              projectSize={project.fieldSizeIn}
              onChange={(v) => setChoice({ ...choice, ...v })}
            />
          </>
        ) : (
          plan && (
            <>
              <p className="ab-import-lead" role="status">
                {plan.summary
                  ? `Kinetic will write ${plan.summary}. Next, choose PathPlanner's folder, the one that holds its settings.json and paths folder. Kinetic asks before it replaces a file.`
                  : 'Nothing can be exported with these choices.'}
              </p>
              {plan.files.map((f, i) => (
                <FileReport key={`${i}:${f.fileName}`} f={f} exporting />
              ))}
            </>
          )
        )}
      </div>
    </Modal>
  );
}
