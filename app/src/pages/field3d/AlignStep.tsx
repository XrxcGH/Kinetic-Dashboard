// "Align and save" on the 3D Field page (ROBOT3D-SPEC §1 "Units and axes" and "Output"): the
// alignment step for an imported robot model, its parts (PartsPanel.tsx), and Save.
//
// - Units and up axis: asked when the model's size does not say them (its plan size is not within 3 times the robot
//   configuration's frame in any unit; shared/cad/align.ts guessUnits and UNIT_GUESS_SURE_FACTOR), with the size each
//   choice would give. Both stay as choices afterward.
// - Forward: one of the model's own axes (+X, -X, +Y, -Y on a Z-up model), or a face clicked in the preview (its normal,
//   flattened; a top or bottom face is refused in words).
// - Origin: the tracking point of the robot configuration (the default), or the model's plan center.
// - Floor: a height above the model’s lowest point.
// - Size: the model's box against the frame and the frame plus bumpers, with the warning in words (align.ts sizeCheck).
// - Save: robot.glb and robot3d.json into the project's TeamCode/src/main/assets/kinetic/robot/ (or Kinetic's own folder
//   without a project), the GLB's size, and the warning above 5 MB. The model store (field/3d/modelStore.ts) does
//   the work; the desktop app's calls are set here (`setModelStoreIo`).
//
// The model: the one an Import CAD just showed (the desktop app exported it into <userData>/cad-preview to show it;
// `adoptPreview`), or the saved one (Open the saved model). Each change shows the model again in the 3D view with the
// new alignment and hidden parts. States are an icon and words, never color alone; the preview canvas has a name and
// every choice it offers has a button.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowHelper, Box3, DirectionalLight, GridHelper, HemisphereLight, Matrix4, Object3D, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3,
  WebGLRenderer, Color, type Intersection,
} from 'three';
import demoGlbUrl from '../../assets/robot3d/demo-robot.glb?url';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import { Icon } from '../../components/icons';
import { askChoice, askConfirm } from '../../components/Modal';
import { plural } from '../../lib/text';
import { Seg } from '../../components/pickers';
import { getAppSetting, useProjectDir } from '../../lib/appSettings';
import { useStyleVersion } from '../../lib/canvas';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { cssVar } from '../../lib/theme';
import { useFieldProject } from '../../field/projectInfo';
import { loadRobotModel, modelToRobotMatrix, robotBoxDims, type RobotMesh } from '../../field/3d/robotMesh';
import {
  alignTwin, decodeModelGeometry, displaySidecar, glbTooBig, modelSaveAvailable, MODEL_GLB_NAME, MODEL_SIDECAR_NAME, MODEL_WARN_BYTES,
  otherModelIn, savedModelInfo, setModelStoreIo, sizeText, useModelStore, type AlignChoices, type ModelGeometry, type ModelStoreIo, type SaveTarget,
} from '../../field/3d/modelStore';
import { usePoiStore } from '../../field/3d/poiStore';
import { INCHES_PER } from '../../../shared/robot3dFrames';
import { robot3dToJson, type LengthUnits, type Robot3d, type UpAxis } from '../../../shared/robot3d';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { closeOfficialFieldDialog } from './OfficialFieldDialog';
import { useEscStops } from '../../robot/autoStop';
import type { Field3dPanelContext } from './panels';
import PartsPanel from './PartsPanel';
import { parseDecimal } from '../../lib/num';
import { useTypedValue } from '../../components/NumberBox';
import './align.css';

// ------------------------------------------------------------------------------------------------ words

/** Words (sentence case, American English; the copy lint reads them). */
export const ALIGN_TEXT = {
  empty: 'Import a CAD model to set where its origin, front, and floor are, hide parts, and save it into the project.',
  openSaved: 'Open the saved model',
  savedHere: (dir: string) => `A saved model is in ${dir}.`,
  browser: 'Saving a model into the project needs the Kinetic desktop app. In this browser, the model shows as it was imported.',
  otherShown: (name: string) => `The 3D view shows another robot now, not ${name}.`,
  showAgain: (name: string) => `Show ${name}`,
  reading: 'Reading the model’s shape…',
  shapeFailed: 'Kinetic could not read the model’s shape, so the size check and the face pick are off.',
  unitsQuestion: 'Kinetic could not tell this model’s units from its size. Which units was it drawn in, and which axis is up?',
  unitsAnswer: 'These are right',
  unitsLegend: 'Units',
  upLegend: 'Up axis',
  forwardLegend: 'Front of the robot',
  forwardHint: 'Pick the model axis that points to the front of the robot, or click a face of the front in the preview.',
  pickFace: 'Click a face',
  pickOn: 'Click a face of the robot’s front in the preview. Press Escape to stop.',
  pickOnRobot: 'Click a face of the robot’s front in the preview, or the button again to stop. Escape also stops the running robot.',
  pickedFace: 'The front is the face you clicked.',
  flatFace: 'That face is flat (a top or a bottom), so it cannot say where the front is. Click a side face.',
  turnPreview: 'Turn the preview',
  previewName: 'Preview of the model in the robot frame. The arrow points to the front of the robot.',
  previewFailed: 'The preview cannot start on this laptop. Use the axis buttons to set the front.',
  originLegend: 'Origin',
  originTracking: 'Tracking point',
  originCenter: 'Model center',
  trackingFrom: (x: number, y: number) => `The tracking point is ${inches(x)} forward and ${inches(y)} left of the frame center (robot configuration).`,
  trackingNone: 'The robot configuration has no tracking offset, so the tracking point is the frame center.',
  centerHint: 'The origin is the middle of the model seen from above.',
  floorLabel: 'Floor above the lowest point',
  floorHint: 'Raise the floor when the model’s lowest point is below the wheels, like a hanging bracket.',
  floorBad: 'The floor needs a number in inches, like 0.25.',
  sizeTitle: 'Size',
  sizeLine: (l: number, w: number, h: number) => `The model is ${inches(l)} long, ${inches(w)} wide, and ${inches(h)} tall.`,
  sizeOk: 'The size matches the robot configuration (within 1 in).',
  sizeDefault: 'No robot configuration was found, so Kinetic compares the model with an 18 in square frame.',
  saveTitle: 'Save',
  saveTo: {
    project: (dir: string) => `Saves ${MODEL_GLB_NAME} and ${MODEL_SIDECAR_NAME} in the project, so they ship in the robot app: ${dir}`,
    app: (dir: string) => `No project folder is set, so the model saves on this laptop: ${dir}. Choose the project folder in Settings to save it into the project.`,
    noTeamCode: (dir: string) => `The project folder has no TeamCode folder, so the model saves on this laptop: ${dir}.`,
  },
  save: 'Save model',
  replace: {
    model: {
      title: 'Replace the saved robot model?',
      text: (dir: string) => `Another robot model is saved in ${dir}. Saving this one replaces its ${MODEL_GLB_NAME} and ${MODEL_SIDECAR_NAME}, and they cannot be brought back.`,
    },
    points: {
      title: 'Replace the saved points?',
      text: (dir: string) => `${MODEL_SIDECAR_NAME} in ${dir} has points or components of its own, and no model. Saving this model replaces the file, and it cannot be brought back.`,
    },
  },
  replaceOk: 'Replace',
  replaceLoses: (what: string) => ` You also lose its ${what}.`,
  replaceKeep: (what: string) => ` This model has none of its ${what}. Keep them if it is the same robot.`,
  replaceKeepOk: 'Keep them',
  replaceAll: 'Replace all',
  saving: 'Saving the model…',
  notSaved: (name: string) => `${name} is not saved yet.`,
  changed: (name: string) => `The changes to ${name} are not saved yet.`,
  saved: (dir: string) => `Saved in ${dir}.`,
  glbSize: (size: string) => `${MODEL_GLB_NAME} is ${size}.`,
  glbBig: (size: string) =>
    `${MODEL_GLB_NAME} is ${size}, over ${sizeText(MODEL_WARN_BYTES)}. It ships inside the robot app, which gets bigger and slower to install. Import the model again at Low quality, then save.`,
  pointsNote: 'Points of interest save in the same robot3d.json.',
} as const;

const UNIT_NAME: Record<LengthUnits, string> = { in: 'Inches', mm: 'Millimeters', m: 'Meters' };
const UNIT_SHORT: Record<LengthUnits, string> = { in: 'in', mm: 'mm', m: 'm' };

function inches(v: number): string {
  const r = Math.round(v * 100) / 100;
  return `${Object.is(r, -0) ? 0 : r} in`;
}

const AXIS_LABEL: Record<string, string> = { '+x': '+X', '-x': '−X', '+y': '+Y', '-y': '−Y', '+z': '+Z', '-z': '−Z' };

// ------------------------------------------------------------------------------------------------ desktop calls

function wrap<A extends unknown[], R>(fn: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  return async (...a) => {
    try {
      return await fn(...a);
    } catch (e) {
      throw new Error(ipcErrorText(e));
    }
  };
}

/** The desktop app's file and CAD calls for the model store. */
const DESKTOP_IO: ModelStoreIo = {
  projectDir: async () => (await getAppSetting<string>('projectDir')) ?? '',
  userDataDir: async () => (await native.app.info()).userDataDir,
  exists: wrap((p: string) => native.fs.exists(p)),
  mkdir: wrap((p: string) => native.fs.mkdir(p)),
  readText: wrap((p: string) => native.fs.readText(p)),
  readBinary: wrap((p: string) => native.fs.readBinary(p)),
  writeText: wrap((p: string, t: string) => native.fs.writeText(p, t)),
  writeBinary: wrap((p: string, b: Uint8Array) => native.fs.writeBinary(p, b)),
  cadExport: wrap((k, o, d) => native.cad.export(k, o, d)),
  cacheInfo: wrap(() => native.cad.cacheInfo()),
};

if (isElectron) setModelStoreIo(DESKTOP_IO);

// ------------------------------------------------------------------------------------------------ the panel

/** The "Align and save" panel: the align step, the parts, and Save, for the model the model store holds. */
export default function AlignSavePanel({ ctx }: { ctx: Field3dPanelContext }) {
  const model = useModelStore((s) => s.model);
  const modelId = useModelStore((s) => s.modelId);
  const showRev = useModelStore((s) => s.showRev);
  const geometry = useModelStore((s) => s.geometry);
  const saveError = useModelStore((s) => s.saveError);
  const project = useFieldProject((s) => s.project);
  const [shapeFailed, setShapeFailed] = useState(false);
  const [saved, setSaved] = useState<{ target: SaveTarget; exists: boolean } | null>(null);
  const [projectDir] = useProjectDir();
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const rootRef = useRef<HTMLDivElement>(null);
  const started = ctx.layers.length > 0;
  const { kind, name, loading } = ctx.robot;
  const shown = !!model && kind === 'model' && !loading && name === model.name;

  const showModel = useCallback(async () => {
    const s = useModelStore.getState();
    if (!s.model || !s.sidecar) return;
    await ctxRef.current.setRobotModel({ name: s.model.name, bytes: s.model.bytes, sidecar: displaySidecar(s.sidecar, s.model.glbUnits) });
  }, []);

  // a model an import shows (desktop): take it from the folder the import showed it from. The state says so itself: a
  // show can finish before React renders `loading`. The whole state is the dependency, so the same name counts again.
  const { robot } = ctx;
  useEffect(() => {
    if (robot.imported && isElectron) void useModelStore.getState().adoptPreview(robot.name);
  }, [robot]);

  // the tracking point from the robot configuration
  useEffect(() => {
    const to = project?.trackingOffset;
    useModelStore.getState().setTracking(to && Number.isFinite(to.xIn) && Number.isFinite(to.yIn) ? { xIn: to.xIn, yIn: to.yIn } : null);
  }, [project?.trackingOffset?.xIn, project?.trackingOffset?.yIn]);

  // the model’s shape, read once per GLB
  const bytes = model?.bytes;
  const glbUnits = model?.glbUnits;
  useEffect(() => {
    if (!bytes || !glbUnits || useModelStore.getState().geometry) return;
    let gone = false;
    setShapeFailed(false);
    const names = (useModelStore.getState().sidecar?.parts ?? []).map((p) => p.name);
    decodeModelGeometry(bytes, glbUnits, names).then(
      (g) => {
        if (!gone) useModelStore.getState().setGeometry(modelId, g);
      },
      () => {
        if (!gone) setShapeFailed(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [bytes, glbUnits, modelId]);

  // each change the view should show (alignment, hidden parts, a saved GLB): shown again, a moment after the last one
  const shownRev = useRef(-1);
  const shownModelId = useRef(-1);
  useEffect(() => {
    if (shownModelId.current !== modelId) {
      // a new model: what the view shows already is this model as it came
      shownModelId.current = modelId;
      shownRev.current = showRev;
      return;
    }
    if (!shown || shownRev.current === showRev) return;
    const t = setTimeout(() => {
      shownRev.current = useModelStore.getState().showRev;
      void showModel();
    }, 250);
    return () => clearTimeout(t);
  }, [showRev, modelId, shown, showModel]);

  // a saved model in the save folder (desktop)
  const savedAt = useModelStore((s) => s.saved?.at ?? 0);
  useEffect(() => {
    let gone = false;
    void savedModelInfo().then(
      (info) => {
        if (!gone) setSaved(info);
      },
      () => {
        if (!gone) setSaved(null);
      },
    );
    return () => {
      gone = true;
    };
  }, [projectDir, savedAt]);

  // UI audit states (a no-op outside the audit), once the 3D view has started: a made-up model, never a real file
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    const states = alignAuditStates({ showModel, root: rootRef, robot: () => ctxRef.current.robot });
    let off: (() => void) | null = null;
    let gone = false;
    queueMicrotask(() => {
      if (!gone) off = addField3dAuditStates('s16-align', states);
    });
    return () => {
      gone = true;
      off?.();
    };
  }, [started, showModel]);

  return (
    <div className="al" ref={rootRef} data-al-panel>
      {!isElectron && (
        <p className="al-line">
          <Icon name="info" size={15} />
          <span>{ALIGN_TEXT.browser}</span>
        </p>
      )}
      {!model ? (
        <>
          <p className="hint al-wrap">{ALIGN_TEXT.empty}</p>
          {saveError && (
            <p className="al-line" role="alert">
              <Icon name="alert" size={15} />
              <span>{saveError}</span>
            </p>
          )}
          {saved?.exists && (
            <>
              <p className="hint al-wrap al-path">{ALIGN_TEXT.savedHere(saved.target.dir)}</p>
              <div className="al-actions">
                <button
                  type="button"
                  className="btn small"
                  disabled={!started || loading}
                  onClick={() => {
                    void useModelStore
                      .getState()
                      .openSaved()
                      .then((ok) => (ok ? showModel() : undefined));
                  }}
                  data-al-open-saved
                >
                  <Icon name="folder" size={14} />
                  {ALIGN_TEXT.openSaved}
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {!shown && (
            <div className="al-note">
              <p className="al-line">
                <Icon name="info" size={15} />
                <span>{loading ? ALIGN_TEXT.reading : ALIGN_TEXT.otherShown(model.name)}</span>
              </p>
              {!loading && (
                <div className="al-actions">
                  <button type="button" className="btn small" disabled={!started} onClick={() => void showModel()} data-al-show>
                    <Icon name="robot" size={14} />
                    {ALIGN_TEXT.showAgain(model.name)}
                  </button>
                </div>
              )}
            </div>
          )}
          {!geometry && !shapeFailed && (
            <p className="al-line" role="status">
              <span className="spinner" aria-hidden />
              <span>{ALIGN_TEXT.reading}</span>
            </p>
          )}
          {shapeFailed && (
            <p className="al-line" role="status">
              <Icon name="alert" size={15} />
              <span>{ALIGN_TEXT.shapeFailed}</span>
            </p>
          )}
          <AlignStep geometry={geometry} />
          {/* keyed by model: the tiny-part switch and the parts it hid belong to one model */}
          <PartsPanel key={modelId} />
          <SaveBox target={saved?.target ?? null} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the align step

/** The size of the model's plan in each unit, for the units question. */
function unitSizes(geometry: ModelGeometry, upAxis: UpAxis): { units: LengthUnits; l: number; w: number }[] {
  const b = geometry.bbox;
  const x = b.max[0] - b.min[0];
  const other = upAxis === 'y' ? b.max[2] - b.min[2] : b.max[1] - b.min[1];
  return (['in', 'mm', 'm'] as const).map((u) => ({ units: u, l: x * INCHES_PER[u], w: other * INCHES_PER[u] }));
}

export function AlignStep({ geometry }: { geometry: ModelGeometry | null }) {
  const choices = useModelStore((s) => s.choices);
  const tracking = useModelStore((s) => s.tracking);
  const robotBBox = useModelStore((s) => s.robotBBox);
  const project = useFieldProject((s) => s.project);
  const [floorText, setFloorText] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickNote, setPickNote] = useState('');
  const escStops = useEscStops();
  const id = useId();
  if (!choices) return null;

  const dims = robotBoxDims(project);
  const set = (patch: Partial<AlignChoices>) => useModelStore.getState().setChoices(patch);
  const guess = geometry ? alignTwin.guessUnits(geometry.bbox, dims.frame, { upAxis: choices.upAxis }) : null;
  const ask = !!guess && !guess.sure && !choices.unitsConfirmed;
  const axes = alignTwin.forwardAxesFor(choices.upAxis);
  const forwardAxis = typeof choices.forward === 'string' ? choices.forward : null;
  const floorTyped = useTypedValue(choices.floorOffsetIn, (v: number) => set({ floorOffsetIn: v }));
  const floorShown = floorText ?? String(choices.floorOffsetIn);
  const floorValue = parseDecimal(floorShown);
  const floorOk = Number.isFinite(floorValue) && Math.abs(floorValue) <= 1000;
  const warning = robotBBox ? alignTwin.sizeCheck(robotBBox, dims.frame, dims.bumperIn) : null;
  const size = robotBBox ? [robotBBox.max[0] - robotBBox.min[0], robotBBox.max[1] - robotBBox.min[1], robotBBox.max[2] - robotBBox.min[2]] : null;

  const onFace = (normal: number[]) => {
    const f = alignTwin.forwardFromFaceNormal(normal, choices.upAxis);
    if (!f) {
      setPickNote(ALIGN_TEXT.flatFace);
      return;
    }
    setPickNote(ALIGN_TEXT.pickedFace);
    setPicking(false);
    set({ forward: f });
  };

  // the up axis: with the units in the question while they are asked (a wrong up axis gives wrong sizes too), else a row
  const upRow = (
    <div className="al-row">
      <span className="al-label">{ALIGN_TEXT.upLegend}</span>
      <Seg
        value={choices.upAxis}
        ariaLabel={ALIGN_TEXT.upLegend}
        options={[
          { value: 'z' as UpAxis, label: 'Z up' },
          { value: 'y' as UpAxis, label: 'Y up' },
        ]}
        onChange={(u) => {
          // an axis that is now up cannot be the front: the front goes back to +X
          const f = choices.forward;
          const keep = typeof f === 'string' ? alignTwin.forwardAxesFor(u).includes(f) : false;
          set({ upAxis: u, ...(keep ? {} : { forward: '+x' as const }) });
        }}
      />
    </div>
  );

  return (
    <div className="al-step" data-al-step>
      {ask && geometry && (
        <div className="al-ask" role="group" aria-labelledby={`${id}-ask`} data-al-ask>
          <p id={`${id}-ask`} className="al-line">
            <Icon name="alert" size={15} />
            <span>{ALIGN_TEXT.unitsQuestion}</span>
          </p>
          <ul className="al-ask-list">
            {unitSizes(geometry, choices.upAxis).map((u) => (
              <li key={u.units}>
                <label className="al-check">
                  <input type="radio" name={`${id}-ask-units`} checked={choices.units === u.units} onChange={() => set({ units: u.units, unitsConfirmed: true })} />
                  <span>
                    {UNIT_NAME[u.units]}: {inches(u.l)} by {inches(u.w)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {upRow}
          <div className="al-actions">
            <button type="button" className="btn small" onClick={() => set({ unitsConfirmed: true })} data-al-ask-ok>
              <Icon name="check" size={14} />
              {ALIGN_TEXT.unitsAnswer}
            </button>
          </div>
        </div>
      )}

      <div className="al-row">
        <span className="al-label" id={`${id}-units`}>
          {ALIGN_TEXT.unitsLegend}
        </span>
        <Seg
          value={choices.units}
          ariaLabel={ALIGN_TEXT.unitsLegend}
          options={(['in', 'mm', 'm'] as const).map((u) => ({ value: u, label: UNIT_SHORT[u], title: UNIT_NAME[u] }))}
          onChange={(u) => set({ units: u, unitsConfirmed: true })}
        />
      </div>
      {!ask && upRow}

      <div className="al-block">
        <span className="al-label">{ALIGN_TEXT.forwardLegend}</span>
        <p className="hint al-wrap">{ALIGN_TEXT.forwardHint}</p>
        <div className="al-forward">
          <Seg
            value={forwardAxis ?? ('' as string)}
            ariaLabel={ALIGN_TEXT.forwardLegend}
            options={axes.map((a) => ({ value: a as string, label: AXIS_LABEL[a] }))}
            onChange={(a) => {
              setPickNote('');
              setPicking(false);
              set({ forward: a as AlignChoices['forward'] & string });
            }}
          />
          <button
            type="button"
            className={`btn small${picking ? ' primary' : ''}`}
            aria-pressed={picking}
            disabled={!geometry}
            onClick={() => {
              setPicking(!picking);
              setPickNote(picking ? '' : ALIGN_TEXT.pickOn);
            }}
            data-al-pick
          >
            <Icon name="pencil" size={14} />
            {ALIGN_TEXT.pickFace}
          </button>
        </div>
        {!forwardAxis && (
          <p className="al-line">
            <Icon name="check" size={15} />
            <span>{ALIGN_TEXT.pickedFace}</span>
          </p>
        )}
        <ModelPreview picking={picking} onFace={onFace} onStop={() => setPicking(false)} />
        <div className="al-status" role="status" aria-live="polite">
          {pickNote && pickNote !== ALIGN_TEXT.pickedFace && (
            <p className="al-line">
              <Icon name={pickNote === ALIGN_TEXT.flatFace ? 'alert' : 'info'} size={15} />
              <span>{pickNote === ALIGN_TEXT.pickOn && escStops ? ALIGN_TEXT.pickOnRobot : pickNote}</span>
            </p>
          )}
        </div>
      </div>

      <div className="al-block">
        <div className="al-row">
          <span className="al-label">{ALIGN_TEXT.originLegend}</span>
          <Seg
            value={choices.origin}
            ariaLabel={ALIGN_TEXT.originLegend}
            options={[
              { value: 'tracking' as const, label: ALIGN_TEXT.originTracking },
              { value: 'center' as const, label: ALIGN_TEXT.originCenter },
            ]}
            onChange={(o) => set({ origin: o })}
          />
        </div>
        <p className="hint al-wrap">
          {choices.origin === 'center' ? ALIGN_TEXT.centerHint : tracking ? ALIGN_TEXT.trackingFrom(tracking.xIn, tracking.yIn) : ALIGN_TEXT.trackingNone}
        </p>
      </div>

      <div className="al-block">
        <label className="al-label" htmlFor={`${id}-floor`}>
          {ALIGN_TEXT.floorLabel}
        </label>
        <div className="al-row">
          <input
            id={`${id}-floor`}
            className="input small al-num"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={!floorOk || undefined}
            aria-describedby={`${id}-floor-hint`}
            value={floorShown}
            onChange={(e) => {
              const t = e.currentTarget.value;
              setFloorText(t);
              const n = parseDecimal(t);
              if (Number.isFinite(n) && Math.abs(n) <= 1000) floorTyped.store(n);
              else floorTyped.refuse();
            }}
            onBlur={() => {
              setFloorText(null);
              floorTyped.end();
            }}
            data-al-floor
          />
          <span className="al-unit">in</span>
        </div>
        <p id={`${id}-floor-hint`} className="hint al-wrap">
          {ALIGN_TEXT.floorHint}
        </p>
        {!floorOk && (
          <p className="al-line" role="alert">
            <Icon name="alert" size={15} />
            <span>{ALIGN_TEXT.floorBad}</span>
          </p>
        )}
      </div>

      {size && (
        <div className="al-block" data-al-size={warning ? 'warn' : 'ok'}>
          <span className="al-label">{ALIGN_TEXT.sizeTitle}</span>
          <p className="al-wrap al-text">{ALIGN_TEXT.sizeLine(size[0], size[1], size[2])}</p>
          <p className="al-line">
            <Icon name={warning ? 'alert' : 'check'} size={15} />
            <span>{warning ?? ALIGN_TEXT.sizeOk}</span>
          </p>
          {dims.source === 'default' && <p className="hint al-wrap">{ALIGN_TEXT.sizeDefault}</p>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the preview

/**
 * A small view of the model in the robot frame (the alignment applied, hidden parts hidden), with an arrow to the
 * front and the floor grid. While `picking`, a click on a face sends that face's normal in the model's own axes.
 * Drawn only when something changes (no animation loop).
 */
function ModelPreview({ picking, onFace, onStop }: { picking: boolean; onFace: (normal: number[]) => void; onStop: () => void }) {
  const model = useModelStore((s) => s.model);
  const sidecar = useModelStore((s) => s.sidecar);
  const styleVersion = useStyleVersion();
  const hostRef = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState(0);
  const [failed, setFailed] = useState(false);
  const view = useRef<{
    canvas: HTMLCanvasElement;
    renderer: WebGLRenderer;
    scene: Scene;
    camera: PerspectiveCamera;
    mesh: RobotMesh | null;
    extras: (ArrowHelper | GridHelper)[];
    draw(): void;
  } | null>(null);
  const onFaceRef = useRef(onFace);
  onFaceRef.current = onFace;

  // the renderer, once, on a canvas of its own (a canvas whose context was let go cannot start another renderer)
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'al-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', ALIGN_TEXT.previewName);
    canvas.setAttribute('data-al-preview', '');
    host.appendChild(canvas);
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      canvas.remove();
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const scene = new Scene();
    scene.add(new HemisphereLight(0xffffff, 0x404040, 2.4));
    const sun = new DirectionalLight(0xffffff, 1.4);
    sun.position.set(1, 1.5, 2.5);
    scene.add(sun);
    const camera = new PerspectiveCamera(35, 1, 0.1, 10000);
    camera.up.set(0, 0, 1);
    const v = {
      canvas,
      renderer,
      scene,
      camera,
      mesh: null as RobotMesh | null,
      extras: [] as (ArrowHelper | GridHelper)[],
      draw() {
        const w = canvas.clientWidth || 240;
        const h = canvas.clientHeight || 180;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      },
    };
    view.current = v;
    const ro = new ResizeObserver(() => v.draw());
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      v.mesh?.dispose();
      for (const x of v.extras) x.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      view.current = null;
    };
  }, []);

  // the model, once per GLB
  const bytes = model?.bytes;
  const [meshRev, setMeshRev] = useState(0);
  useEffect(() => {
    const v = view.current;
    if (!v || !bytes) return;
    let gone = false;
    void loadRobotModel({ bytes, alignment: null }, robotBoxDims(null)).then(
      (mesh) => {
        if (gone || view.current !== v) {
          mesh.dispose();
          return;
        }
        if (v.mesh) {
          v.scene.remove(v.mesh.root);
          v.mesh.dispose();
        }
        v.mesh = mesh;
        v.scene.add(mesh.root);
        setMeshRev((r) => r + 1);
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [bytes]);

  // the alignment, the hidden parts, the arrow, the grid, and the camera
  useEffect(() => {
    const v = view.current;
    if (!v || !v.mesh || !model || !sidecar) return;
    const display = displaySidecar(sidecar, model.glbUnits);
    const frame = v.mesh.root.getObjectByName('robot3d.modelFrame');
    if (frame) {
      frame.matrix.fromArray(modelToRobotMatrix(display.alignment));
      frame.matrixWorldNeedsUpdate = true;
    }
    const hidden = new Set(sidecar.parts.filter((p) => p.hidden).map((p) => p.name));
    frame?.traverse((o) => {
      if (o === frame) return;
      const n = typeof o.userData.name === 'string' ? o.userData.name : o.name;
      if (n && sidecar.parts.some((p) => p.name === n)) o.visible = !hidden.has(n);
    });
    v.mesh.root.updateMatrixWorld(true);
    // the old arrow and grid go, with their GPU buffers (a floor typed digit by digit makes one each)
    for (const x of v.extras) {
      v.scene.remove(x);
      x.dispose();
    }
    const box = new Box3().setFromObject(v.mesh.root, true);
    const sizeV = box.isEmpty() ? new Vector3(18, 18, 18) : box.getSize(new Vector3());
    const center = box.isEmpty() ? new Vector3() : box.getCenter(new Vector3());
    const span = Math.max(sizeV.x, sizeV.y, sizeV.z, 1);
    const accent = new Color(cssVar('--accent') || '#6d4aff');
    const muted = new Color(cssVar('--muted') || '#888888');
    const arrow = new ArrowHelper(new Vector3(1, 0, 0), new Vector3(center.x, center.y, 0.05 * span), span * 0.9, accent, span * 0.18, span * 0.1);
    const grid = new GridHelper(span * 2, 8, muted, muted);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(center.x, center.y, 0);
    v.extras = [arrow, grid];
    for (const x of v.extras) v.scene.add(x);
    const az = ((35 + turn * 90) * Math.PI) / 180;
    const d = span * 2.4;
    v.camera.position.set(center.x + Math.cos(az) * d, center.y + Math.sin(az) * d, center.z + d * 0.75);
    v.camera.lookAt(center);
    v.draw();
  }, [model, sidecar, turn, meshRev, styleVersion]);

  // a click on a face while picking
  useEffect(() => {
    const canvas = view.current?.canvas;
    canvas?.classList.toggle('is-picking', picking);
    if (!canvas || !picking) return;
    const onClick = (e: MouseEvent) => {
      const v = view.current;
      if (!v || !v.mesh) return;
      const r = canvas.getBoundingClientRect();
      const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new Raycaster();
      ray.setFromCamera(ndc, v.camera);
      const visible = (o: Object3D | null): boolean => {
        for (let x = o; x; x = x.parent) if (!x.visible) return false;
        return true;
      };
      const hit = ray.intersectObject(v.mesh.root, true).find((h: Intersection) => h.face && visible(h.object));
      if (!hit || !hit.face) return;
      const frame = v.mesh.root.getObjectByName('robot3d.modelFrame');
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      if (frame) n.transformDirection(new Matrix4().copy(frame.matrixWorld).invert());
      onFaceRef.current([n.x, n.y, n.z]);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onStop();
    };
    canvas.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.classList.remove('is-picking');
      canvas.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [picking, onStop]);

  return (
    <div className="al-preview">
      {failed ? (
        <p className="al-line">
          <Icon name="alert" size={15} />
          <span>{ALIGN_TEXT.previewFailed}</span>
        </p>
      ) : (
        <>
          <div ref={hostRef} className="al-canvas-host" />
          <div className="al-actions">
            <button type="button" className="btn small ghost" onClick={() => setTurn((t) => (t + 1) % 4)} data-al-turn>
              <Icon name="refresh" size={14} />
              {ALIGN_TEXT.turnPreview}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ save

/** Saves the model; asks first when that replaces a model, or points, that are not this one's. */
async function saveModel() {
  const other = await otherModelIn().catch(() => null); // Save itself says why it cannot find the folder
  let keep = false;
  if (other) {
    const ask = ALIGN_TEXT.replace[other.has];
    const ours = useModelStore.getState().sidecar;
    const points = other.points ? plural(other.points, 'point') : '';
    const components = other.components ? plural(other.components, 'component') : '';
    // this model's own points and components always win; the old ones can stay only where it has none
    const lost = [ours?.pois.length ? points : '', ours?.components.length ? components : ''].filter(Boolean).join(' and ');
    const spare = [ours?.pois.length ? '' : points, ours?.components.length ? '' : components].filter(Boolean).join(' and ');
    const message = `${ask.text(other.dir)}${lost && ALIGN_TEXT.replaceLoses(lost)}${spare && ALIGN_TEXT.replaceKeep(spare)}`;
    if (spare) {
      const answer = await askChoice({
        title: ask.title,
        message,
        choices: [
          { id: 'keep', label: ALIGN_TEXT.replaceKeepOk },
          { id: 'all', label: ALIGN_TEXT.replaceAll, danger: true },
        ],
      });
      if (!answer) return;
      keep = answer === 'keep';
    } else if (!(await askConfirm({ title: ask.title, message, okLabel: ALIGN_TEXT.replaceOk, danger: true, focusCancel: true }))) return;
  }
  await useModelStore.getState().save({ keep });
}

function SaveBox({ target }: { target: SaveTarget | null }) {
  const name = useModelStore((s) => s.model?.name ?? '');
  const saved = useModelStore((s) => s.saved);
  const dirty = useModelStore((s) => s.dirty);
  const saving = useModelStore((s) => s.saving);
  const saveError = useModelStore((s) => s.saveError);
  const id = useId();
  const can = modelSaveAvailable();
  const where = target
    ? target.place === 'project'
      ? ALIGN_TEXT.saveTo.project(target.dir)
      : target.projectWithoutTeamCode
        ? ALIGN_TEXT.saveTo.noTeamCode(target.dir)
        : ALIGN_TEXT.saveTo.app(target.dir)
    : null;
  const size = saved ? sizeText(saved.bytes) : null;

  return (
    <section className="al-save" aria-labelledby={`${id}-title`} data-al-save={saving ? 'saving' : saveError ? 'error' : dirty ? 'dirty' : 'saved'}>
      <h4 id={`${id}-title`} className="al-subtitle">
        {ALIGN_TEXT.saveTitle}
      </h4>
      {where && <p className="hint al-wrap al-path">{where}</p>}
      <p className="hint al-wrap">{ALIGN_TEXT.pointsNote}</p>
      <div className="al-status" role="status" aria-live="polite">
        {saving ? (
          <p className="al-line">
            <span className="spinner" aria-hidden />
            <span>{ALIGN_TEXT.saving}</span>
          </p>
        ) : dirty ? (
          <p className="al-line al-path">
            <Icon name="pencil" size={15} />
            <span>{saved ? ALIGN_TEXT.changed(name) : ALIGN_TEXT.notSaved(name)}</span>
          </p>
        ) : saved ? (
          <p className="al-line al-path">
            <Icon name="check" size={15} />
            <span>{ALIGN_TEXT.saved(saved.dir)}</span>
          </p>
        ) : null}
        {saveError && (
          <p className="al-line">
            <Icon name="alert" size={15} />
            <span>{saveError}</span>
          </p>
        )}
        {saved && size && (
          <p className="al-line">
            <Icon name={glbTooBig(saved.bytes) ? 'alert' : 'file'} size={15} />
            <span>{glbTooBig(saved.bytes) ? ALIGN_TEXT.glbBig(size) : ALIGN_TEXT.glbSize(size)}</span>
          </p>
        )}
      </div>
      <div className="al-actions">
        <button type="button" className="btn small primary" disabled={!can || saving} onClick={() => void saveModel()} data-al-save-btn>
          <Icon name="download" size={14} />
          {ALIGN_TEXT.save}
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ audit states

/** The state names, in order. */
export const ALIGN_AUDIT_STATES = [
  'Align and save: idle',
  'Align and save: units asked',
  'Align and save: size warning',
  'Align and save: parts hidden',
  'Align and save: saved',
] as const;

/** The made-up model's name (the demo robot's GLB under another name; no file is read). */
const AUDIT_MODEL = 'Sample robot';

interface AlignAuditHooks {
  showModel(): Promise<void>;
  root: { current: HTMLDivElement | null };
  robot(): Field3dPanelContext['robot'];
}

let auditBytes: Promise<ArrayBuffer> | null = null;

function alignAuditStates(h: AlignAuditHooks): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const wait = async (ok: () => boolean) => {
    for (let i = 0; i < 150 && !ok(); i++) await new Promise((r) => setTimeout(r, 40));
  };
  const prepare = async (tweak: (store: typeof useModelStore) => void) => {
    // the same page whichever state ran before: the official field dialog and the POI editor close first
    closeOfficialFieldDialog();
    usePoiStore.getState().select(null);
    if (!auditBytes) auditBytes = fetch(demoGlbUrl).then((r) => r.arrayBuffer());
    const bytes = await auditBytes;
    const sidecar = { ...(demoSidecar as unknown as Robot3d), name: AUDIT_MODEL, pois: [] };
    useModelStore.getState().setModel({ name: AUDIT_MODEL, bytes, sidecar, key: null, origin: 'audit' });
    await wait(() => !!useModelStore.getState().geometry);
    tweak(useModelStore);
    await h.showModel();
    await wait(() => h.robot().kind === 'model' && !h.robot().loading);
    await frames();
    h.root.current?.scrollIntoView({ block: 'start' });
    await frames();
  };
  return [
    { name: ALIGN_AUDIT_STATES[0], enter: () => prepare(() => {}) },
    {
      name: ALIGN_AUDIT_STATES[1],
      enter: () =>
        prepare((store) => {
          // a model whose size says no unit: the shape at a sixth of its size, the units not confirmed
          const s = store.getState();
          const g = s.geometry;
          if (!g) return;
          const k = 1 / 6;
          const scaled: ModelGeometry = {
            bbox: { min: g.bbox.min.map((v) => v * k) as typeof g.bbox.min, max: g.bbox.max.map((v) => v * k) as typeof g.bbox.max },
            positions: g.positions.map((p) => p.map((v) => v * k)),
            parts: g.parts.map((p) => ({ ...p, size: p.size * k })),
          };
          s.setGeometry(s.modelId, scaled);
          s.setChoices({ unitsConfirmed: false });
        }),
    },
    { name: ALIGN_AUDIT_STATES[2], enter: () => prepare((store) => store.getState().setChoices({ units: 'mm', unitsConfirmed: true })) },
    {
      name: ALIGN_AUDIT_STATES[3],
      enter: () =>
        prepare((store) => {
          const s = store.getState();
          const names = (s.sidecar?.parts ?? []).slice(0, 2).map((p) => p.name);
          s.setPartsHidden(names, true);
        }),
    },
    {
      name: ALIGN_AUDIT_STATES[4],
      enter: () =>
        prepare((store) => {
          const s = store.getState();
          if (!s.sidecar) return;
          const dir = 'C:/Users/team/FtcRobotController/TeamCode/src/main/assets/kinetic/robot';
          const saved = {
            place: 'project' as const,
            dir,
            glbPath: `${dir}/${MODEL_GLB_NAME}`,
            jsonPath: `${dir}/${MODEL_SIDECAR_NAME}`,
            bytes: Math.round(6.2 * 1024 * 1024),
            glbUnits: s.sidecar.alignment.units,
            sidecarText: robot3dToJson(s.sidecar),
            at: Date.now(),
          };
          store.setState({ saved, dirty: false, saveError: '' });
        }),
    },
  ];
}
