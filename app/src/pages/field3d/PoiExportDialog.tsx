// The 3D Field page's Export points section (ROBOT3D-SPEC §2 "Export"): the points of interest of the
// robot model shown, used in team code three ways. Each action opens one dialog with a preview first; the math is
// field/3d/poiExport.ts (pure).
//
// - Copy as Java: the constants snippet, previewed, then copied to the clipboard (nothing is sent), like the servo range
//   finder and the controller bindings.
// - Write to tunables: needs the robot connected (its tunables list) and the desktop app (it edits the source). The
//   suggested rows start unticked; the person ticks each one, can change its point axis, sign, and units, and then
//   tuning/writeCode.tsx shows the dry-run diff and applies it through source.writeTunables. Without a robot, without a
//   match, or in the browser, the dialog says why in plain words and offers Copy as Java. In a project made from the
//   Kinetic starter template, the map's entries with `poi` (lib/useTemplateProject.ts) hint their fields,
//   and those rows come first with the entry's note.
// - Publish mechanism points: the open Auto Builder project's robot.mechanisms, previewed as a before and after table
//   (frame-center point = POI + the project's trackingOffset, heading = POI yaw; height, pitch, and roll dropped).
//   Matching entries update xIn, yIn, and headingDeg only; a point with no entry is added only when ticked. Saved
//   through autobuilder/files/saveFiles.ts saveProject. With no project open it offers to open one, and it never saves a default
//   project into a folder nobody chose. Other unsaved project edits are named first, since the save writes them too.
//
// Layer rule: this page file is the only one that imports autobuilder/ and tuning/ for the export;
// field/3d/poiExport.ts imports neither. Audit states: exportAudit.ts, made-up values only, nothing saved.
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { KMechanism, TunableField } from '@shared/protocol';
import type { Poi } from '../../../shared/robot3d';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import {
  COMPONENT_NOTE, POI_AXES, POI_AXIS_LABEL, UNIT_LABEL, applyMechanismPoints, componentPois, defaultMechanismChoice, hintsFirst, matchTunables,
  numericTunables, planMechanismPoints, poisJava, templateTunableHints, tunableValue, unitOfText, unitsFor, type ExportUnit, type MechanismPointRow, type PoiAxis,
  type TunableSuggestion,
} from '../../field/3d/poiExport';
import { usePoiStore } from '../../field/3d/poiStore';
import { useAutoBuilder } from '../../autobuilder/store';
import { hasUnsavedProject } from '../../autobuilder/files/fileText';
import { lastLocation, locationLabel } from '../../autobuilder/files/storageLocation';
import { openLocation, openOtherFolder, openProjectFolder, openRobot } from '../../autobuilder/files/openLocation';
import { saveProject } from '../../autobuilder/files/saveFiles';
import { useWriteToCode } from '../../tuning/writeCode';
import { useRobot } from '../../robot/store';
import { isElectron } from '../../lib/ipc';
import { useTemplateProject } from '../../lib/useTemplateProject';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { plural } from '../../lib/text';
import { addExportAuditStates, type ExportAuditInput, type ExportDialogKind } from './exportAudit';
import type { Field3dPanelContext } from './panels';
import './poiExport.css';

export const EXPORT_TEXT = {
  intro: 'Use these points in team code: as Java constants, in the robot’s tunables, or as Auto Builder mechanism points.',
  none: 'No points yet. Add one under Points of interest.',
  count: (n: number, model: string) => (model ? `${plural(n, 'point')} on ${model}` : plural(n, 'point')),
  java: 'Copy as Java',
  tunables: 'Write to tunables',
  mechanisms: 'Publish mechanism points',
  javaTitle: 'Copy as Java',
  javaHint: 'Paste the class inside your constants class. Nothing is sent to the robot.',
  copied: (n: number) => `Copied ${plural(n, 'point')} as Java constants.`,
  tunablesTitle: 'Write to tunables',
  noRobot: 'Connect to the robot to see its tunables. Kinetic suggests a tunable for a point when its name has the point’s name and an axis, like CAMERA_X_IN.',
  noMatch: 'None of the robot’s tunables has a point’s name and an axis, like CAMERA_X_IN or INTAKE_HEIGHT_MM.',
  noDesktop: 'Writing to your code needs the Kinetic desktop app, because it edits the .java and .kt files in your project folder.',
  tunablesHint: 'Tick each row to write. Check the point, the sign, and the units: the next step shows the code change before anything is written.',
  mechTitle: 'Publish as Auto Builder mechanism points',
  noProject: 'Open the Auto Builder project first, so the points go into its robot configuration.',
  flat: 'Mechanism points are flat: X and Y from the frame center, and the heading. Height, pitch, and roll are left out.',
  dirty: 'The project has other unsaved changes. Saving writes them too.',
  saved: (n: number) => `Saved ${plural(n, 'mechanism point')} in the Auto Builder project.`,
} as const;

/** The export dialog open now, and the audit's made-up input (null outside the audit). */
interface ExportView {
  open: ExportDialogKind | null;
  audit: ExportAuditInput | null;
}

const useExportView = create<ExportView>(() => ({ open: null, audit: null }));

const num = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return String(r === 0 ? 0 : r);
};

/** "X 9.5, Y -0.5 in, 180°" */
const pointText = (p: { xIn: number; yIn: number; headingDeg: number }) => `X ${num(p.xIn)}, Y ${num(p.yIn)} in, ${num(p.headingDeg)}°`;

export default function PoiExportPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const livePois = usePoiStore((s) => s.pois);
  const liveModel = usePoiStore((s) => s.modelName);
  const { open, audit } = useExportView();
  const [status, setStatus] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const wc = useWriteToCode();
  const pois = audit ? audit.pois : livePois;
  const modelName = audit ? audit.modelName : liveModel;
  const loading = ctx.robot.loading && !audit;
  const disabled = loading || pois.length === 0;
  const setOpen = (o: ExportDialogKind | null) => useExportView.setState({ open: o });
  const close = () => useExportView.setState({ open: null });

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  const robotRef = useRef(ctx.robot);
  robotRef.current = ctx.robot;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addExportAuditStates({
      robot: () => robotRef.current,
      setAudit: (input) => useExportView.setState({ audit: input, open: input?.open ?? null }),
      scrollTo: () => rootRef.current?.scrollIntoView({ block: 'nearest' }),
    });
  }, [started]);
  // leaving the page closes a dialog and drops audit values
  useEffect(() => () => useExportView.setState({ open: null, audit: null }), []);

  return (
    <div className="pe" ref={rootRef} data-pe>
      <p className="hint">{EXPORT_TEXT.intro}</p>
      <p className="pe-line" data-pe-count={pois.length}>
        <Icon name={pois.length ? 'list' : 'info'} size={15} />
        <span>{pois.length ? EXPORT_TEXT.count(pois.length, modelName) : EXPORT_TEXT.none}</span>
      </p>
      <div className="pe-actions">
        <button type="button" className="btn small" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen('java')} data-pe-open="java">
          <Icon name="copy" size={14} />
          {EXPORT_TEXT.java}
        </button>
        <button type="button" className="btn small" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen('tunables')} data-pe-open="tunables">
          <Icon name="code" size={14} />
          {EXPORT_TEXT.tunables}
        </button>
        <button type="button" className="btn small" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen('mechanisms')} data-pe-open="mechanisms">
          <Icon name="route" size={14} />
          {EXPORT_TEXT.mechanisms}
        </button>
      </div>
      <div className="pe-status" role="status" aria-live="polite">
        {status && (
          <p className="pe-line">
            <Icon name="check" size={15} />
            <span>{status}</span>
          </p>
        )}
      </div>

      {open === 'java' && <JavaDialog pois={pois} modelName={modelName} onClose={close} onDone={setStatus} />}
      {open === 'tunables' && <TunablesDialog pois={pois} audit={audit} onClose={close} onJava={() => setOpen('java')} start={wc.start} busy={wc.busy} />}
      {open === 'mechanisms' && <MechanismsDialog pois={pois} audit={audit} onClose={close} onDone={setStatus} />}
      {wc.dialog}
    </div>
  );
}

const returnFocus = (kind: ExportDialogKind) => () => document.querySelector<HTMLElement>(`[data-pe-open="${kind}"]`);

/** The component note, when any point rides on a component. */
function ComponentNote({ pois }: { pois: readonly Poi[] }) {
  if (!componentPois(pois).length) return null;
  return (
    <p className="pe-line" data-pe-component-note>
      <Icon name="info" size={15} />
      <span>{COMPONENT_NOTE}</span>
    </p>
  );
}

// ------------------------------------------------------------------------------------------------ Copy as Java

function JavaDialog({ pois, modelName, onClose, onDone }: { pois: Poi[]; modelName: string; onClose(): void; onDone(text: string): void }) {
  const text = useMemo(() => poisJava(modelName, pois), [modelName, pois]);
  const copy = async () => {
    try {
      // nothing is sent: the constants go to the clipboard for the team's code
      await navigator.clipboard.writeText(text);
      notify(EXPORT_TEXT.copied(pois.length), 'ok');
      onDone(EXPORT_TEXT.copied(pois.length));
      onClose();
    } catch (e) {
      notifyError('Could not copy to the clipboard', e);
    }
  };
  return (
    <Modal
      title={EXPORT_TEXT.javaTitle}
      onClose={onClose}
      width={680}
      returnFocus={returnFocus('java')}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void copy()} data-pe-copy>
            <Icon name="copy" size={14} />
            Copy
          </button>
        </>
      }
    >
      <div className="pe-dialog" data-pe-dialog="java">
        <p className="hint">{EXPORT_TEXT.javaHint}</p>
        <ComponentNote pois={pois} />
        <pre className="code pe-code" tabIndex={0} aria-label="Java constants" data-pe-java>
          {text}
        </pre>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ Write to tunables

interface TunableRow {
  on: boolean;
  poiId: string;
  axis: PoiAxis;
  negate: boolean;
  unit: ExportUnit;
}

/** The units a row starts with for an axis: the field's metadata when it fits, else the suggestion's, else in or deg. */
function unitForAxis(s: TunableSuggestion, axis: PoiAxis): ExportUnit {
  const allowed = unitsFor(axis);
  if (allowed.includes(s.unit)) return s.unit;
  const meta = unitOfText(s.field.units);
  return meta && allowed.includes(meta) ? meta : allowed[0];
}

function TunablesDialog(props: {
  pois: Poi[];
  audit: ExportAuditInput | null;
  onClose(): void;
  onJava(): void;
  start(changes: { field: TunableField; value: unknown }[]): Promise<void>;
  busy: boolean;
}) {
  const { pois, audit, onClose, onJava, start, busy } = props;
  const liveConnected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const groups = useRobot((s) => s.tunables);
  const connected = audit ? audit.robot !== 'none' : liveConnected;
  const fields = useMemo(() => (connected ? numericTunables(audit ? [] : groups) : []), [connected, audit, groups]);
  const byId = useMemo(() => new Map(fields.map((f) => [f.id, f as TunableField])), [fields]);
  const { project: template } = useTemplateProject();
  const hints = useMemo(() => (template && !audit ? templateTunableHints(template.targets, fields) : []), [template, audit, fields]);
  const suggestions = useMemo(() => hintsFirst(matchTunables(pois, fields, hints)), [pois, fields, hints]);
  const [rows, setRows] = useState<Record<string, TunableRow>>({});
  const rowOf = (s: TunableSuggestion): TunableRow => rows[s.field.id] ?? { on: false, poiId: s.poiId, axis: s.axis, negate: s.negate, unit: s.unit };
  const setRow = (s: TunableSuggestion, patch: Partial<TunableRow>) => setRows((m) => ({ ...m, [s.field.id]: { ...rowOf(s), ...patch } }));

  const reason = !connected ? EXPORT_TEXT.noRobot : !suggestions.length ? EXPORT_TEXT.noMatch : !isElectron ? EXPORT_TEXT.noDesktop : '';
  const chosen = suggestions.filter((s) => rowOf(s).on && pois.some((p) => p.id === rowOf(s).poiId));
  const valueOf = (s: TunableSuggestion) => {
    const r = rowOf(s);
    const p = pois.find((q) => q.id === r.poiId);
    return p ? tunableValue(p, r.axis, r.negate, r.unit, s.field.type) : null;
  };
  const review = () => {
    const changes = chosen.flatMap((s) => {
      const field = byId.get(s.field.id);
      const value = valueOf(s);
      return field && value !== null ? [{ field, value }] : [];
    });
    void start(changes);
  };

  return (
    <Modal
      title={EXPORT_TEXT.tunablesTitle}
      onClose={onClose}
      width={760}
      returnFocus={returnFocus('tunables')}
      actions={
        <>
          {reason ? (
            <button type="button" className="btn" onClick={onJava} data-pe-instead>
              <Icon name="copy" size={14} />
              Copy as Java instead
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            {reason ? 'Close' : 'Cancel'}
          </button>
          {!reason && (
            <button type="button" className={`btn primary ${busy ? 'busy' : ''}`} disabled={!chosen.length || busy} onClick={review} data-pe-review>
              Review {plural(chosen.length, 'change')}
            </button>
          )}
        </>
      }
    >
      <div className="pe-dialog" data-pe-dialog="tunables" data-pe-reason={!connected ? 'noRobot' : !suggestions.length ? 'noMatch' : !isElectron ? 'noDesktop' : 'ready'}>
        {reason ? (
          <p className="pe-line">
            <Icon name="info" size={15} />
            <span>{reason}</span>
          </p>
        ) : (
          <>
            <p className="hint">{EXPORT_TEXT.tunablesHint}</p>
            <ComponentNote pois={pois} />
            <table className="pe-table" data-pe-tunables>
              <caption className="sr-only">Suggested tunables for the points</caption>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Write</span>
                  </th>
                  <th scope="col">Tunable</th>
                  <th scope="col">From</th>
                  <th scope="col">Flip sign</th>
                  <th scope="col">Units</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {suggestions.map((s) => {
                  const r = rowOf(s);
                  const v = valueOf(s);
                  const assumed = s.unitFrom === 'assumed' && r.unit === s.unit;
                  const hint = s.reason === 'hint' ? hints.find((h) => h.field === s.field.id) : undefined;
                  return (
                    <tr key={s.field.id} data-pe-row={s.field.id}>
                      <td>
                        <input type="checkbox" checked={r.on} aria-label={`Write ${s.field.name}`} onChange={(e) => setRow(s, { on: e.currentTarget.checked })} />
                      </td>
                      <th scope="row">
                        <span className="pe-name mono">{s.field.name}</span>
                        <span className="pe-note">{s.field.group.split('.').pop()}</span>
                        {hint && <span className="pe-note">{hint.note ? `Starter template: ${hint.note}` : 'Starter template'}</span>}
                      </th>
                      <td>
                        <select
                          className="select small"
                          aria-label={`Point and axis for ${s.field.name}`}
                          value={`${r.poiId}|${r.axis}`}
                          onChange={(e) => {
                            const [poiId, axis] = e.currentTarget.value.split('|') as [string, PoiAxis];
                            setRow(s, { poiId, axis, unit: unitsFor(axis).includes(r.unit) ? r.unit : unitForAxis(s, axis) });
                          }}
                        >
                          {pois.map((p) => (
                            <optgroup key={p.id} label={p.name}>
                              {POI_AXES.map((a) => (
                                <option key={a} value={`${p.id}|${a}`}>
                                  {p.name} {POI_AXIS_LABEL[a]}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input type="checkbox" checked={r.negate} aria-label={`Flip the sign for ${s.field.name}`} onChange={(e) => setRow(s, { negate: e.currentTarget.checked })} />
                      </td>
                      <td>
                        <select className="select small" aria-label={`Units of ${s.field.name}`} value={r.unit} onChange={(e) => setRow(s, { unit: e.currentTarget.value as ExportUnit })}>
                          {unitsFor(r.axis).map((u) => (
                            <option key={u} value={u}>
                              {UNIT_LABEL[u]}
                            </option>
                          ))}
                        </select>
                        {assumed && <span className="pe-note">Assumed</span>}
                      </td>
                      <td className="pe-num">
                        {v === null ? '' : String(v)}
                        <span className="sr-only"> {UNIT_LABEL[r.unit]}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ mechanism points

function MechanismsDialog({ pois, audit, onClose, onDone }: { pois: Poi[]; audit: ExportAuditInput | null; onClose(): void; onDone(text: string): void }) {
  const location = useAutoBuilder((s) => s.location);
  const project = useAutoBuilder((s) => s.project);
  const busy = useAutoBuilder((s) => s.busy);
  const dirtyLive = useAutoBuilder(hasUnsavedProject);
  const liveConnected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const made = audit?.project ?? null;
  const open = made ? true : location.kind !== 'none';
  const mechanisms: readonly KMechanism[] = made ? made.mechanisms : project.robot.mechanisms;
  const offset = made ? made.trackingOffset : project.robot.trackingOffset;
  const where = made ? made.label : location.kind === 'none' ? '' : locationLabel(location);
  const dirty = made ? made.dirty : dirtyLive;
  const rows = useMemo(() => planMechanismPoints(pois, mechanisms, offset), [pois, mechanisms, offset]);
  const [chosen, setChosen] = useState<Set<string>>(() => defaultMechanismChoice(rows));
  // a project opened from this dialog: its matching entries start ticked, as when the dialog opens with it
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const firstKey = useRef(`${open}|${where}`);
  useEffect(() => {
    if (firstKey.current === `${open}|${where}`) return;
    firstKey.current = `${open}|${where}`;
    setChosen(defaultMechanismChoice(rowsRef.current));
  }, [open, where]);
  const toggle = (r: MechanismPointRow, on: boolean) =>
    setChosen((s) => {
      const next = new Set(s);
      if (on) next.add(r.poiId);
      else next.delete(r.poiId);
      return next;
    });
  const picked = rows.filter((r) => chosen.has(r.poiId) && !r.same);
  const last = lastLocation();
  const canLast = !!last && (last.kind === 'robot' ? liveConnected : isElectron);

  const apply = async () => {
    if (made || !open || !picked.length) return;
    const ids = new Set(picked.map((r) => r.poiId));
    useAutoBuilder.getState().editProject((p) => ({
      ...p,
      robot: { ...p.robot, mechanisms: applyMechanismPoints(p.robot.mechanisms, planMechanismPoints(pois, p.robot.mechanisms, p.robot.trackingOffset), ids) },
    }));
    if (await saveProject({ quiet: true })) {
      notify(EXPORT_TEXT.saved(ids.size), 'ok');
      onDone(EXPORT_TEXT.saved(ids.size));
      onClose();
    }
  };

  return (
    <Modal
      title={EXPORT_TEXT.mechTitle}
      onClose={onClose}
      width={760}
      returnFocus={returnFocus('mechanisms')}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {open && (
            <button type="button" className={`btn primary ${busy ? 'busy' : ''}`} disabled={!picked.length || !!busy || !!made} onClick={() => void apply()} data-pe-save>
              Save {plural(picked.length, 'mechanism point')}
            </button>
          )}
        </>
      }
    >
      <div className="pe-dialog" data-pe-dialog="mechanisms">
        {!open ? (
          <>
            <p className="pe-line" data-pe-no-project>
              <Icon name="info" size={15} />
              <span>{EXPORT_TEXT.noProject}</span>
            </p>
            <div className="pe-open">
              {canLast && last && (
                <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void openLocation(last)} title={locationLabel(last)}>
                  <Icon name="folder" size={14} />
                  Open the last project
                </button>
              )}
              {isElectron && !canLast && (
                <button type="button" className="btn small" disabled={!!busy} onClick={() => void openProjectFolder()}>
                  <Icon name="folder" size={14} />
                  Open project folder
                </button>
              )}
              {isElectron && (
                <button type="button" className="btn small" disabled={!!busy} onClick={() => void openOtherFolder()}>
                  <Icon name="folder" size={14} />
                  Choose a folder
                </button>
              )}
              {liveConnected && last?.kind !== 'robot' && (
                <button type="button" className="btn small" disabled={!!busy} onClick={() => void openRobot()}>
                  <Icon name="robot" size={14} />
                  Open from the robot
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <dl className="pe-facts">
              <dt>Project</dt>
              <dd className="pe-wrap">{where}</dd>
              <dt>Tracking point</dt>
              <dd data-pe-offset>
                X {num(offset.xIn)}, Y {num(offset.yIn)} in from the frame center
              </dd>
            </dl>
            <p className="hint">{EXPORT_TEXT.flat}</p>
            <ComponentNote pois={pois} />
            {dirty && (
              <p className="pe-line" data-pe-dirty>
                <Icon name="alert" size={15} />
                <span>{EXPORT_TEXT.dirty}</span>
              </p>
            )}
            <table className="pe-table" data-pe-mechanisms>
              <caption className="sr-only">Mechanism points before and after</caption>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Save</span>
                  </th>
                  <th scope="col">Point</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.poiId} data-pe-mech={r.index >= 0 ? (r.same ? 'same' : 'update') : 'new'}>
                    <td>
                      <input
                        type="checkbox"
                        checked={chosen.has(r.poiId) && !r.same}
                        disabled={r.same}
                        aria-label={r.index >= 0 ? `Update ${r.mechanismName}` : `Add ${r.poiName} as a mechanism point`}
                        onChange={(e) => toggle(r, e.currentTarget.checked)}
                      />
                    </td>
                    <th scope="row">
                      <span className="pe-name">{r.poiName}</span>
                      {r.component && <span className="pe-note">On {r.component}, at its zero</span>}
                    </th>
                    <td className="pe-num">{r.before ? pointText(r.before) : <span className="pe-note">Not in the project</span>}</td>
                    <td className="pe-num">
                      {pointText(r.after)}
                      {r.same && <span className="pe-note">No change</span>}
                      {r.index < 0 && <span className="pe-note">Added when ticked</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Modal>
  );
}
