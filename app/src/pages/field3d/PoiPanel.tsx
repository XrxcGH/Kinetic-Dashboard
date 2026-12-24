// The 3D Field page's Points of interest panel: the POIs of the robot model shown
// (field/3d/poiStore.ts), listed with their type icon and visibility, and edited with numbers in a dialog (so the side
// column, and the 3D view beside it, keep their height): name, color from the
// palette or custom with a contrast-checked label, label text, type, position in the robot frame (inches from the
// tracking point: +X forward, +Y left, +Z up), yaw, pitch, and roll in degrees, a camera's field of view and resolution
// (the Limelight 3A preset or custom), visibility, and notes. "Export robot3d.json" saves the file KineticRobot.poi
// reads and says where it goes.
//
// "Place on the model" (amendment W17-e): a switch that hands the 3D view's left-button presses on the robot
// to placing (field/3d/picking.ts: click to put the chosen point on the surface, Shift or "Always snap" to snap to the
// nearest vertex, edge midpoint, or face center, drag to slide it along the surface, drag the arrow tip to aim it), the
// point it places, and six nudge buttons (0.25 in a press, 1 in with Shift) along the robot frame's axes, named with
// their keys; the arrow keys and Page Up and Page Down do the same on the buttons and on the 3D view while placing. The
// state lives in usePoiStore (`place`, `setPlace`), which the view reads.
//
// Every field is a native control with a visible label, so Tab reaches it and screen readers read its name; a number
// that is not valid shows a message in words under its field (tied by aria-describedby) and changes nothing until it is.
// Up and Down arrows step a number field (Shift for 10 times, Alt for a tenth).
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { Modal } from '../../components/Modal';
import { useTypedValue } from '../../components/NumberBox';
import { saveTextFile } from '../../lib/files';
import { palette, useStyleVersion } from '../../lib/canvas';
import { readableInk } from '../../field/fieldInk';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import {
  CAMERA_PRESETS, POI_TYPES, POI_TYPE_LABEL, cameraFromPreset, parseRobot3d, poiLabelText, type Poi, type PoiType,
} from '../../../shared/robot3d';
import {
  POI_EXPORT_PLACES, POI_PALETTE, POI_LABEL_THEMES, ROBOT3D_FILE_NAME, exportRobot3dText, parsePoiNumber, placeTargetId, poiColorProblem, poiLabelInk, poiLabelInks,
  poiNameProblem, poiNumberProblem, usePoiStore, type PoiEditResult, type PoiPatch, type PoiTheme,
} from '../../field/3d/poiStore';
import { NUDGES, NUDGE_FAST_IN, NUDGE_STEP_IN, nudgeDelta, nudged } from '../../field/3d/picking';
import { addPoiAuditStates, showDemoRobot } from './auditStates';
import type { Field3dPanelContext } from './panels';
import './poi.css';

/** The icon of each POI type (always shown with the type's name). */
export const POI_TYPE_ICON: Record<PoiType, IconName> = {
  camera: 'camera',
  intake: 'arrowDown',
  shooterExit: 'rocket',
  sensor: 'wifi',
  wheel: 'refresh',
  centerOfMass: 'record',
  custom: 'pencil',
};

export const POI_TEXT = {
  intro: 'Points on the robot that robot code can read with KineticRobot.poi("Name").',
  empty: 'No points yet. Add one to start.',
  loading: 'Loading the robot model…',
  frame: 'Inches from the tracking point: +X forward, +Y left, +Z up.',
  angles: 'Degrees: yaw turns left, pitch tilts up, and roll turns about the point’s forward direction.',
  labelPlaceholder: 'Same as the name',
  exportWhere: (project: string, robot: string) =>
    `Put the file in your project at ${project} (built into the robot app), or on the robot at ${robot}, where a newer copy is used.`,
  saved: (path: string) => `Saved ${path}.`,
  downloaded: `Downloaded ${ROBOT3D_FILE_NAME}.`,
  deleted: (name: string) => `Deleted ${name}. Undo brings it back.`,
  added: (name: string) => `Added ${name} at the tracking point.`,
  undone: 'Undid the last change.',
  placeHint: 'Click the robot in the 3D view to put the point there. Hold Shift to snap to the nearest vertex, edge midpoint, or face center. Drag along the robot to slide the point, and drag the arrow tip to aim it.',
  placeOff: 'Off: dragging the 3D view moves the camera.',
  placeOn: 'On: the 3D view places the point. Drag off the robot to move the camera.',
  placeNone: 'Add a point first.',
  nudgeKeys: `Arrow keys move forward, back, left, and right, and Page Up and Page Down move up and down: ${NUDGE_STEP_IN} in a press, ${NUDGE_FAST_IN} in with Shift.`,
  moved: (name: string, x: number, y: number, z: number) => `Moved ${name} to X ${x}, Y ${y}, Z ${z} in.`,
} as const;

const DEMO = parseRobot3d(demoSidecar).value;
const DEMO_POIS: Poi[] = DEMO?.pois ?? [];
const DEMO_FILE_NAME = DEMO?.name ?? '';
const THEME_NAME: Record<PoiTheme, string> = { light: 'Light theme', dark: 'Dark theme' };

/** The row's second line: the type when the name does not already say it, and "Hidden" for a hidden point. */
function rowDetail(p: Poi): string {
  const parts = p.name.trim().toLowerCase() === POI_TYPE_LABEL[p.type].toLowerCase() ? [] : [POI_TYPE_LABEL[p.type]];
  if (!p.visible) parts.push(parts.length ? 'hidden' : 'Hidden');
  return parts.join(', ');
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

export default function PoiPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const pois = usePoiStore((s) => s.pois);
  const selectedId = usePoiStore((s) => s.selectedId);
  const canUndo = usePoiStore((s) => s.past.length > 0);
  const saveError = usePoiStore((s) => s.saveError);
  const modelName = usePoiStore((s) => s.modelName);
  const [addType, setAddType] = useState<PoiType>('camera');
  const [status, setStatus] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const { kind, name, loading } = ctx.robot;
  useEffect(() => {
    if (loading) return;
    usePoiStore.getState().loadModel({ kind, name }, kind === 'demo' ? DEMO_FILE_NAME : name, kind === 'demo' ? DEMO_POIS : undefined);
  }, [kind, name, loading]);

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  // leaving the page turns "Place on the model" off
  useEffect(() => () => usePoiStore.getState().setPlace({ on: false, note: '' }), []);
  useEffect(() => {
    if (!started) return;
    return addPoiAuditStates({
      showDemo: () => showDemoRobot(() => ctxRef.current.robot),
      allLayers() {
        for (const r of ctxRef.current.layers) if (!r.on) ctxRef.current.setLayer(r.id, true);
      },
      select: (id) => usePoiStore.getState().select(id),
      firstOf(type) {
        const list = usePoiStore.getState().pois;
        return (type === 'camera' ? list.find((p) => p.type === 'camera') : list.find((p) => p.type !== 'camera'))?.id ?? null;
      },
      scrollTo(part) {
        const root = rootRef.current;
        // the editor is a dialog (rendered into document.body)
        const el = part === 'camera' ? document.querySelector('[data-poi-camera]') : part === 'editor' ? document.querySelector('[data-poi-editor]') : root;
        el?.scrollIntoView({ block: 'nearest' });
      },
    });
  }, [started]);

  const selected = pois.find((p) => p.id === selectedId) ?? null;
  const say = (text: string) => setStatus(text);

  const exportFile = async () => {
    const text = exportRobot3dText(modelName, pois);
    try {
      const path = await saveTextFile(ROBOT3D_FILE_NAME, text, [{ name: 'Robot model points', extensions: ['json'] }], 'application/json');
      if (path) say(path === 'download' ? POI_TEXT.downloaded : POI_TEXT.saved(path));
    } catch (e) {
      say(`Could not save ${ROBOT3D_FILE_NAME}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="poi" ref={rootRef} data-poi-panel>
      <p className="hint poi-intro">{POI_TEXT.intro}</p>
      {loading ? (
        <p className="poi-line" role="status">
          <Icon name="refresh" size={15} />
          <span>{POI_TEXT.loading}</span>
        </p>
      ) : pois.length === 0 ? (
        <p className="poi-line">
          <Icon name="info" size={15} />
          <span>{POI_TEXT.empty}</span>
        </p>
      ) : (
        <ul className="poi-list" aria-label="Points of interest" data-poi-list>
          {pois.map((p) => (
            <li key={p.id} className={`poi-row${p.id === selectedId ? ' selected' : ''}`}>
              <button
                type="button"
                className="poi-pick"
                aria-haspopup="dialog"
                onClick={() => usePoiStore.getState().select(p.id)}
                data-poi-row={p.id}
              >
                <span className="poi-swatch" style={{ background: p.color }} aria-hidden />
                <Icon name={POI_TYPE_ICON[p.type]} size={15} />
                <span className="poi-row-text">
                  <span className="poi-row-name">{p.name}</span>
                  {rowDetail(p) && <span className="poi-row-type">{rowDetail(p)}</span>}
                </span>
              </button>
              <label className="poi-show" title={p.visible ? `Hide ${p.name} in the 3D view` : `Show ${p.name} in the 3D view`}>
                <input
                  type="checkbox"
                  checked={p.visible}
                  aria-label={`Show ${p.name}`}
                  onChange={(e) => usePoiStore.getState().edit(p.id, { visible: e.currentTarget.checked })}
                />
                <Icon name="eye" size={14} />
                <span className="sp-sr-only">{p.visible ? 'Shown' : 'Hidden'}</span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="poi-actions">
        <label className="poi-add">
          <span className="sp-sr-only">Type of the new point</span>
          <select className="select small" value={addType} onChange={(e) => setAddType(e.currentTarget.value as PoiType)} disabled={loading} data-poi-add-type>
            {POI_TYPES.map((t) => (
              <option key={t} value={t}>
                {POI_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn small"
          disabled={loading}
          onClick={() => {
            const p = usePoiStore.getState().add(addType);
            say(POI_TEXT.added(p.name));
          }}
          data-poi-add
        >
          <Icon name="plus" size={14} />
          Add point
        </button>
        <button
          type="button"
          className="btn small ghost"
          disabled={!canUndo}
          title="Undo the last change to the points"
          onClick={() => {
            if (usePoiStore.getState().undo()) say(POI_TEXT.undone);
          }}
          data-poi-undo
        >
          <Icon name="undo" size={14} />
          Undo
        </button>
      </div>

      <PlaceSection pois={pois} loading={loading} />

      {selected && <PoiEditor key={selected.id} poi={selected} others={pois.filter((p) => p.id !== selected.id)} onStatus={say} />}

      <div className="poi-export">
        <button type="button" className="btn small" disabled={loading} onClick={() => void exportFile()} data-poi-export>
          <Icon name="download" size={14} />
          Export {ROBOT3D_FILE_NAME}
        </button>
        <p className="hint poi-where">{POI_TEXT.exportWhere(POI_EXPORT_PLACES.project, POI_EXPORT_PLACES.robot)}</p>
      </div>

      <div className="poi-status" role="status" aria-live="polite">
        {saveError && (
          <p className="poi-line">
            <Icon name="alert" size={15} />
            <span>{saveError}</span>
          </p>
        )}
        {status && (
          <p className="poi-line">
            <Icon name="info" size={15} />
            <span>{status}</span>
          </p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ place on the model

function PlaceSection({ pois, loading }: { pois: Poi[]; loading: boolean }) {
  const id = useId();
  const place = usePoiStore((s) => s.place);
  const targetId = usePoiStore((s) => placeTargetId(s));
  const target = pois.find((p) => p.id === targetId) ?? null;
  const set = usePoiStore.getState().setPlace;
  const nudge = (key: string, shift: boolean): boolean => {
    const delta = nudgeDelta(key, shift);
    if (!delta || !target) return false;
    const next = nudged(target, delta);
    if (usePoiStore.getState().edit(target.id, next).ok) set({ note: POI_TEXT.moved(target.name, next.xIn, next.yIn, next.zIn) });
    return true;
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (nudge(e.key, e.shiftKey)) e.preventDefault();
  };
  const disabled = loading || !target;
  return (
    <fieldset className="poi-group poi-place" data-poi-place>
      <legend>Place on the model</legend>
      <div className="poi-place-row">
        <button
          type="button"
          className={`btn small${place.on ? ' primary' : ''}`}
          aria-pressed={place.on}
          aria-describedby={`${id}-state`}
          disabled={disabled && !place.on}
          onClick={() => set({ on: !place.on, note: '' })}
          data-poi-place-toggle
        >
          <Icon name="pencil" size={14} />
          Place on the model
        </button>
      </div>
      <p id={`${id}-state`} className="poi-line" data-poi-place-state={place.on && target ? 'on' : 'off'}>
        <Icon name={!target ? 'info' : place.on ? 'check' : 'x'} size={15} />
        <span>{!target ? POI_TEXT.placeNone : place.on ? POI_TEXT.placeOn : POI_TEXT.placeOff}</span>
      </p>
      <div className="poi-field">
        <label htmlFor={`${id}-target`}>Point to place</label>
        <select
          id={`${id}-target`}
          className="select small"
          value={targetId ?? ''}
          disabled={loading || pois.length === 0}
          onChange={(e) => set({ id: e.currentTarget.value || null, note: '' })}
          data-poi-place-target
        >
          {pois.length === 0 && <option value="">No points</option>}
          {pois.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name.trim().toLowerCase() === POI_TYPE_LABEL[p.type].toLowerCase() ? p.name : `${p.name} (${POI_TYPE_LABEL[p.type]})`}
            </option>
          ))}
        </select>
      </div>
      <label className="checkbox poi-place-snap">
        <input type="checkbox" checked={place.snap} disabled={disabled} onChange={(e) => set({ snap: e.currentTarget.checked })} data-poi-place-snap />
        <span>Always snap (Shift snaps too)</span>
      </label>
      <p className="hint poi-frame">{POI_TEXT.placeHint}</p>
      {target && (
        <p className="poi-place-pos" data-poi-place-pos>
          {target.name}: X {fmt(target.xIn)}, Y {fmt(target.yIn)}, Z {fmt(target.zIn)} in; yaw {fmt(target.yawDeg)}°, pitch {fmt(target.pitchDeg)}°
        </p>
      )}
      <p className="hint poi-frame">{POI_TEXT.frame}</p>
      <div className="poi-nudges" role="group" aria-label={target ? `Move ${target.name}` : 'Move the point'} aria-describedby={`${id}-keys`} onKeyDown={onKey} data-poi-nudges>
        {NUDGES.map((n) => {
          const axis = n.axis[0] ? `${n.axis[0] > 0 ? '+' : '-'}X` : n.axis[1] ? `${n.axis[1] > 0 ? '+' : '-'}Y` : `${n.axis[2] > 0 ? '+' : '-'}Z`;
          return (
            <button
              key={n.key}
              type="button"
              className="btn small ghost poi-nudge"
              disabled={disabled}
              aria-label={`${n.word}, ${axis}`}
              aria-keyshortcuts={n.key}
              title={`${n.keyName}; Shift moves ${NUDGE_FAST_IN} in`}
              onClick={(e) => nudge(n.key, e.shiftKey)}
              data-poi-nudge={n.key}
            >
              <span className="poi-nudge-word">{n.word}</span>
              <span className="poi-nudge-axis">{axis}</span>
            </button>
          );
        })}
      </div>
      <p id={`${id}-keys`} className="hint poi-frame">
        {POI_TEXT.nudgeKeys}
      </p>
      <div className="poi-status" role="status" aria-live="polite">
        {place.note && (
          <p className="poi-line">
            <Icon name="info" size={15} />
            <span>{place.note}</span>
          </p>
        )}
      </div>
    </fieldset>
  );
}

// ------------------------------------------------------------------------------------------------ the editor

function PoiEditor({ poi, others, onStatus }: { poi: Poi; others: Poi[]; onStatus: (text: string) => void }) {
  const id = useId();
  const edit = (patch: PoiPatch, coalesce?: string) => usePoiStore.getState().edit(poi.id, patch, coalesce);
  // number field problems show under their group (a grid cell is too narrow for a sentence)
  const [problems, setProblems] = useState<Record<string, string>>({});
  const num = (field: string) => ({
    field,
    problemId: `${id}-${field}-problem`,
    onProblem: (text: string) => setProblems((m) => (m[field] === text ? m : { ...m, [field]: text })),
  });
  const groupProblems = (fields: string[]) =>
    fields.map((f) => <Problem key={f} id={`${id}-${f}-problem`} text={problems[f] ?? ''} />);
  const canUndo = usePoiStore((s) => s.past.length > 0);
  const close = () => usePoiStore.getState().select(null);
  const cam = poi.camera;
  const preset = cam?.preset ? CAMERA_PRESETS.find((p) => p.id === cam.preset) : undefined;

  return (
    <Modal
      title={
        <span className="poi-editor-title">
          <Icon name={POI_TYPE_ICON[poi.type]} size={16} />
          <span>Edit {poi.name}</span>
        </span>
      }
      onClose={close}
      width={540}
      returnFocus={() => document.querySelector<HTMLElement>(`[data-poi-row="${CSS.escape(poi.id)}"]`) ?? document.querySelector<HTMLElement>('[data-poi-add]')}
      actions={
        <>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              if (usePoiStore.getState().remove(poi.id)) onStatus(POI_TEXT.deleted(poi.name));
            }}
            data-poi-delete
          >
            <Icon name="trash" size={14} />
            Delete point
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={!canUndo}
            onClick={() => {
              if (usePoiStore.getState().undo()) onStatus(POI_TEXT.undone);
            }}
            data-poi-editor-undo
          >
            <Icon name="undo" size={14} />
            Undo
          </button>
          <button type="button" className="btn primary" onClick={close} data-poi-done>
            Done
          </button>
        </>
      }
    >
      <div className="poi-editor" data-poi-editor>

        <TextField
          label="Name"
          value={poi.name}
          check={(v) => poiNameProblem(v, others)}
          onCommit={(v) => edit({ name: v.trim() }, 'name')}
          hint="Robot code asks for the point by this name."
          data="name"
        />

        <div className="poi-field">
          <label htmlFor={`${id}-type`}>Type</label>
          <div className="poi-type">
            <Icon name={POI_TYPE_ICON[poi.type]} size={16} />
            <select id={`${id}-type`} className="select small" value={poi.type} onChange={(e) => edit({ type: e.currentTarget.value as PoiType })} data-poi-type>
              {POI_TYPES.map((t) => (
                <option key={t} value={t}>
                  {POI_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <TextField label="Label" value={poi.label} placeholder={POI_TEXT.labelPlaceholder} onCommit={(v) => edit({ label: v }, 'label')} data="label" />

        <ColorField poi={poi} onColor={(hex, coalesce) => edit({ color: hex }, coalesce)} />

        <fieldset className="poi-group">
          <legend>Position</legend>
          <p className="hint poi-frame">{POI_TEXT.frame}</p>
          <div className="poi-grid3">
            <NumberField label="X" {...num('xIn')} unit="in" unitWord="inches" value={poi.xIn} onCommit={(v) => edit({ xIn: v }, 'xIn')} />
            <NumberField label="Y" {...num('yIn')} unit="in" unitWord="inches" value={poi.yIn} onCommit={(v) => edit({ yIn: v }, 'yIn')} />
            <NumberField label="Z" {...num('zIn')} unit="in" unitWord="inches" value={poi.zIn} onCommit={(v) => edit({ zIn: v }, 'zIn')} />
          </div>
          {groupProblems(['xIn', 'yIn', 'zIn'])}
        </fieldset>

        <fieldset className="poi-group">
          <legend>Direction</legend>
          <p className="hint poi-frame">{POI_TEXT.angles}</p>
          <div className="poi-grid3">
            <NumberField label="Yaw" {...num('yawDeg')} unit="°" unitWord="degrees" value={poi.yawDeg} onCommit={(v) => edit({ yawDeg: v }, 'yawDeg')} />
            <NumberField label="Pitch" {...num('pitchDeg')} unit="°" unitWord="degrees" value={poi.pitchDeg} min={-90} max={90} onCommit={(v) => edit({ pitchDeg: v }, 'pitchDeg')} />
            <NumberField label="Roll" {...num('rollDeg')} unit="°" unitWord="degrees" value={poi.rollDeg} onCommit={(v) => edit({ rollDeg: v }, 'rollDeg')} />
          </div>
          {groupProblems(['yawDeg', 'pitchDeg', 'rollDeg'])}
        </fieldset>

        {cam && (
          <fieldset className="poi-group" data-poi-camera>
            <legend>Camera</legend>
            <div className="poi-field">
              <label htmlFor={`${id}-preset`}>Preset</label>
              <select
                id={`${id}-preset`}
                className="select small"
                value={preset?.id ?? ''}
                onChange={(e) => {
                  const p = CAMERA_PRESETS.find((x) => x.id === e.currentTarget.value);
                  if (p) edit({ camera: cameraFromPreset(p) });
                }}
                data-poi-preset
              >
                {CAMERA_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="" disabled={!!preset}>
                  Custom
                </option>
              </select>
              <span className="hint">
                {preset
                  ? `${preset.name}: ${fmt(preset.hfovDeg)}° by ${fmt(preset.vfovDeg)}°, ${preset.resolution[0]} by ${preset.resolution[1]} pixels (datasheet values; type your own after a calibration).`
                  : 'Custom values. Pick a preset to use its datasheet values.'}
              </span>
            </div>
            <div className="poi-grid2">
              <NumberField label="Horizontal field of view" {...num('camera.hfovDeg')} unit="°" unitWord="degrees" value={cam.hfovDeg} min={0.1} max={179.9} onCommit={(v) => edit({ camera: { hfovDeg: v } }, 'hfov')} />
              <NumberField label="Vertical field of view" {...num('camera.vfovDeg')} unit="°" unitWord="degrees" value={cam.vfovDeg} min={0.1} max={179.9} onCommit={(v) => edit({ camera: { vfovDeg: v } }, 'vfov')} />
              <NumberField label="Width" {...num('camera.width')} unit="px" unitWord="pixels" value={cam.resolution[0]} min={1} step={1} onCommit={(v) => edit({ camera: { resolution: [v, cam.resolution[1]] } }, 'width')} />
              <NumberField label="Height" {...num('camera.height')} unit="px" unitWord="pixels" value={cam.resolution[1]} min={1} step={1} onCommit={(v) => edit({ camera: { resolution: [cam.resolution[0], v] } }, 'height')} />
            </div>
            {groupProblems(['camera.hfovDeg', 'camera.vfovDeg', 'camera.width', 'camera.height'])}
          </fieldset>
        )}

        <label className="checkbox poi-visible">
          <input type="checkbox" checked={poi.visible} onChange={(e) => edit({ visible: e.currentTarget.checked })} data-poi-visible />
          <span>Show in the 3D view</span>
        </label>

        <div className="poi-field">
          <label htmlFor={`${id}-notes`}>Notes</label>
          <textarea id={`${id}-notes`} className="textarea" rows={2} value={poi.notes} onChange={(e) => edit({ notes: e.currentTarget.value }, 'notes')} data-poi-notes />
        </div>

      </div>
    </Modal>
  );
}

/** The problem line under a field: an alert icon and the words (the color is never the only sign). */
function Problem({ id, text }: { id: string; text: string }) {
  if (!text) return null;
  return (
    <p id={id} className="poi-problem">
      <Icon name="alert" size={14} />
      <span>{text}</span>
    </p>
  );
}

function TextField(p: {
  label: string;
  value: string;
  placeholder?: string;
  hint?: string;
  check?: (v: string) => string;
  onCommit: (v: string) => PoiEditResult;
  data: string;
}) {
  const id = useId();
  const [text, setText] = useState(p.value);
  const [problem, setProblem] = useState('');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(p.value);
  }, [p.value]);
  const onText = (v: string) => {
    setText(v);
    const m = p.check?.(v) ?? '';
    if (m) return setProblem(m);
    const r = p.onCommit(v);
    setProblem(r.ok ? '' : r.problems[0]?.message ?? '');
  };
  const described = [problem ? `${id}-problem` : '', p.hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="poi-field">
      <label htmlFor={id}>{p.label}</label>
      <input
        id={id}
        className="input small"
        type="text"
        value={text}
        placeholder={p.placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem ? true : undefined}
        aria-describedby={described}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          setText(p.value);
          setProblem('');
        }}
        onChange={(e) => onText(e.currentTarget.value)}
        data-poi-field={p.data}
      />
      <Problem id={`${id}-problem`} text={problem} />
      {p.hint && (
        <span id={`${id}-hint`} className="hint">
          {p.hint}
        </span>
      )}
    </div>
  );
}

function NumberField(p: {
  label: string;
  /** The field key (poiStore POI_FIELD_NAME): xIn, pitchDeg, camera.hfovDeg, ... */
  field: string;
  /** The id of the problem line the group shows for this field. */
  problemId: string;
  onProblem: (text: string) => void;
  unit: string;
  unitWord: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (v: number) => PoiEditResult;
}) {
  const id = useId();
  const [text, setText] = useState(fmt(p.value));
  const [problem, setProblemText] = useState('');
  const focused = useRef(false);
  const report = useRef(p.onProblem);
  report.current = p.onProblem;
  const setProblem = (text: string) => {
    setProblemText(text);
    report.current(text);
  };
  useEffect(() => {
    if (!focused.current) setText(fmt(p.value));
  }, [p.value]);
  // Each good number is saved while it is typed; the old one comes back when the text turns bad ("1,000" after "1").
  const typed = useTypedValue(p.value, p.onCommit);
  const refuse = (why: string) => {
    typed.refuse();
    setProblem(why);
  };
  const commit = (v: number) => {
    const m = poiNumberProblem(p.field, v);
    if (m) return refuse(m);
    const r = typed.store(v);
    if (r.ok) setProblem('');
    else refuse(r.problems[0]?.message ?? '');
  };
  const onText = (v: string) => {
    setText(v);
    const n = parsePoiNumber(v, p.field);
    if ('error' in n) return refuse(n.error);
    commit(n.value);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const base = p.step ?? 1;
    const step = e.shiftKey ? base * 10 : e.altKey && !p.step ? 0.1 : base;
    const parsed = parsePoiNumber(text, p.field);
    const from = 'value' in parsed ? parsed.value : p.value;
    let v = Math.round((from + (e.key === 'ArrowUp' ? step : -step)) * 1000) / 1000;
    if (p.min !== undefined) v = Math.max(p.min, v);
    if (p.max !== undefined) v = Math.min(p.max, v);
    setText(fmt(v));
    commit(v);
  };
  return (
    <div className="poi-num">
      <label htmlFor={id}>
        {p.label} <span aria-hidden>({p.unit})</span>
        <span className="sp-sr-only">, {p.unitWord}</span>
      </label>
      <input
        id={id}
        className="input small poi-num-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={text}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? p.problemId : undefined}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          setText(fmt(p.value));
          setProblem('');
          typed.end();
        }}
        onChange={(e) => onText(e.currentTarget.value)}
        onKeyDown={onKey}
        data-poi-num={p.field}
      />
    </div>
  );
}

function ColorField({ poi, onColor }: { poi: Poi; onColor: (hex: string, coalesce?: string) => PoiEditResult }) {
  const id = useId();
  const [text, setText] = useState(poi.color);
  const [problem, setProblem] = useState('');
  const focused = useRef(false);
  const styleVersion = useStyleVersion();
  useEffect(() => {
    if (!focused.current) setText(poi.color);
  }, [poi.color]);
  const inks = useMemo(() => poiLabelInks(poi.color, readableInk), [poi.color]);
  // the label as it reads in the theme in use now (custom theme colors too)
  const live = useMemo(() => {
    const P = palette();
    return { bg: P.panel, ...poiLabelInk(poi.color, P.panel, P.text, readableInk) };
  }, [poi.color, styleVersion]);
  const inPalette = POI_PALETTE.some((c) => c.hex === poi.color);
  const label = poiLabelText(poi);
  return (
    <fieldset className="poi-group">
      <legend>Color</legend>
      <div className="poi-swatches" role="radiogroup" aria-label="Marker color">
        {POI_PALETTE.map((c) => (
          <label key={c.hex} className="poi-swatch-pick" title={c.name}>
            <input type="radio" name={`${id}-color`} checked={poi.color === c.hex} onChange={() => onColor(c.hex)} aria-label={c.name} data-poi-color={c.hex} />
            <span className="poi-swatch-dot" style={{ background: c.hex }} aria-hidden />
          </label>
        ))}
      </div>
      <div className="poi-field">
        <label htmlFor={`${id}-hex`}>{inPalette ? 'Custom color' : 'Custom color (in use)'}</label>
        <input
          id={`${id}-hex`}
          className="input small mono"
          type="text"
          value={text}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onFocus={() => {
            focused.current = true;
          }}
          onBlur={() => {
            focused.current = false;
            setText(poi.color);
            setProblem('');
          }}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setText(v);
            const m = poiColorProblem(v);
            if (m) return setProblem(m);
            const r = onColor(v.trim().toLowerCase(), 'color');
            setProblem(r.ok ? '' : r.problems[0]?.message ?? '');
          }}
          data-poi-hex
        />
        <Problem id={`${id}-problem`} text={problem} />
      </div>
      <div className="poi-inks" role="group" aria-label="Label contrast">
        {(['light', 'dark'] as const).map((t) => (
          <div key={t} className="poi-ink">
            <span className="poi-chip" style={{ background: POI_LABEL_THEMES[t].bg, color: inks[t].ink }}>
              {label}
            </span>
            <span className="poi-ink-text">
              <Icon name={inks[t].ok ? 'check' : 'alert'} size={13} />
              {THEME_NAME[t]}: {inks[t].ratio.toFixed(1)}:1{inks[t].ok ? '' : ', hard to read'}
            </span>
          </div>
        ))}
        {(live.bg.toLowerCase() !== POI_LABEL_THEMES.light.bg && live.bg.toLowerCase() !== POI_LABEL_THEMES.dark.bg) && (
          <div className="poi-ink">
            <span className="poi-chip" style={{ background: live.bg, color: live.ink }}>
              {label}
            </span>
            <span className="poi-ink-text">
              <Icon name={live.ok ? 'check' : 'alert'} size={13} />
              Your theme: {live.ratio.toFixed(1)}:1{live.ok ? '' : ', hard to read'}
            </span>
          </div>
        )}
      </div>
      <p className="hint">The label text is the marker color, darkened or lightened until it reads at 4.5:1 or better.</p>
    </fieldset>
  );
}
