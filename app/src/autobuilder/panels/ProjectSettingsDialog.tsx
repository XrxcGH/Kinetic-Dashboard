// Project settings (kinetic.project.json): robot configuration with a live top-view diagram, global movement
// constraints with physical cap warnings and the battery-safe scale, field frame / preset / alliance flip, controller
// defaults and named commands, the robot's extensions (robot.envelope, after the named commands), and the no-go
// areas.  Every change goes through store.editProject (undoable).
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  AllianceColor,
  AllianceFlip,
  AutoFrame,
  CollisionMode,
  DrivetrainType,
  KEnvelopeExtension,
  KMechanism,
  KNamedCommandInfo,
  KPid,
  KProject,
  KRobotConfig,
  KRobotEnvelope,
} from '@shared/protocol';
import { Modal } from '../../components/Modal';
import { redoKeys, shortcutLabel } from '../../lib/platform';
import { FIELD_PRESETS } from '../../field/presets';
import type { SeasonPack } from '@shared/season';
import { useActiveSeason } from '../../lib/season';
import { ALLIANCE_FLIP_LABELS, motorWheelSpeedIn, patchNamedPieces, patchNamedScores, robotEnvelope } from '../model';
import { envelopeBoxFor, envelopeCheck, extensionReach, type EnvelopeBox, type EnvelopeResult } from '../../practice/legality';
import { useNav } from '../../lib/nav';
import { canRedo, canUndo, useAutoBuilder, type ProjectTab } from '../store';
import { ConstraintsEditor } from './ConstraintsEditor';
import { Msg, NumberField, Segmented, SelectField, SwitchRow, TextField, newGesture } from './controls';
import { usePhysical, useProjectEditor } from './hooks';
import { KeepOutPanel } from './KeepOutPanel';
import { changeProjectFrame, formatNumber, patchRobot, robotWarnings } from './logic';
import { RobotDiagram } from './RobotDiagram';
import './panels.css';
import './envelope.css';

export interface ProjectSettingsDialogProps {
  open: boolean;
  tab: ProjectTab;
  onTab(t: ProjectTab): void;
  onClose(): void;
}

const TABS: { id: ProjectTab; label: string }[] = [
  { id: 'robot', label: 'Robot' },
  { id: 'constraints', label: 'Constraints' },
  { id: 'field', label: 'Field' },
  { id: 'controller', label: 'Controller and commands' },
  { id: 'keepOut', label: 'No-go areas' },
];

export function ProjectSettingsDialog({ open, tab, onTab, onClose }: ProjectSettingsDialogProps) {
  const baseId = useId();
  const undo = useAutoBuilder((s) => s.undo);
  const redo = useAutoBuilder((s) => s.redo);
  const undoable = useAutoBuilder((s) => canUndo(s, 'project'));
  const redoable = useAutoBuilder((s) => canRedo(s, 'project'));
  const dirty = useAutoBuilder((s) => s.projectEntry.dirty);
  if (!open) return null;
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    let next = -1;
    if (dir) next = (i + dir + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onTab(TABS[next].id);
    document.getElementById(`${baseId}-tab-${TABS[next].id}`)?.focus();
  };
  return (
    <Modal
      title="Project settings"
      onClose={onClose}
      width="min(1000px, 94vw)"
      headerExtra={dirty ? <span className="badge warn ab-unsaved"><span aria-hidden>●</span> Unsaved</span> : undefined}
      actions={
        <>
          <span className="hint ab-dialog-note">Changes apply right away. Save the project to keep them.</span>
          <button type="button" className="btn" disabled={!undoable} onClick={() => undo('project')} title={shortcutLabel('Undo (Ctrl+Z)')}>
            Undo
          </button>
          <button type="button" className="btn" disabled={!redoable} onClick={() => redo('project')} title={shortcutLabel(`Redo (${redoKeys()})`)}>
            Redo
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="ab-ps">
        <div className="tabs ab-ps-tabs" role="tablist" aria-label="Project settings sections">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              id={`${baseId}-tab-${t.id}`}
              type="button"
              role="tab"
              className={`tab${tab === t.id ? ' active' : ''}`}
              aria-selected={tab === t.id}
              aria-controls={`${baseId}-panel`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} className="ab-ps-panel" tabIndex={-1}>
          {tab === 'robot' && <RobotTab />}
          {tab === 'constraints' && <ConstraintsTab />}
          {tab === 'field' && <FieldTab />}
          {tab === 'controller' && <ControllerTab />}
          {tab === 'keepOut' && <KeepOutPanel wide />}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ robot

function RobotTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const physical = usePhysical();
  const r = project.robot;
  const setRobot = (patch: Partial<KRobotConfig>, g: string, extra?: Partial<KProject>) => edit((p) => ({ ...p, ...extra, robot: patchRobot(p.robot, patch) }), g);
  const warnings = robotWarnings(r);
  const sameAsFrame = r.bumperIn === 0;
  const mech = (i: number, patch: Partial<KMechanism>, g: string) => {
    const mechanisms = r.mechanisms.slice();
    mechanisms[i] = { ...mechanisms[i], ...patch };
    setRobot({ mechanisms }, g);
  };
  return (
    <div className="ab-ps-robot">
      <div className="ab-ps-form">
        <fieldset className="ab-fs">
          <legend>Frame and bumpers</legend>
          <div className="ab-grid2">
            <NumberField label="Frame width" unit="in" value={r.widthIn} min={0} minExclusive max={60} step={0.5} decimals={3} hint="Side to side" onChange={(v, g) => setRobot({ widthIn: v! }, g)} onDone={done} />
            <NumberField label="Frame length" unit="in" value={r.lengthIn} min={0} minExclusive max={60} step={0.5} decimals={3} hint="Front to back" onChange={(v, g) => setRobot({ lengthIn: v! }, g)} onDone={done} />
          </div>
          <SwitchRow
            label="Bumpers or perimeter same as the frame"
            checked={sameAsFrame}
            onChange={(v) => {
              setRobot({ bumperIn: v ? 0 : 0.75 }, newGesture('bumper'));
              done();
            }}
          />
          {!sameAsFrame && (
            <NumberField className="row" label="Bumper thickness" unit="in" value={r.bumperIn} min={0} max={6} step={0.25} decimals={3} hint="Added on every side" onChange={(v, g) => setRobot({ bumperIn: v! }, g)} onDone={done} />
          )}
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Drivetrain</legend>
          <Segmented<DrivetrainType>
            label="Type"
            block
            columns={2}
            value={r.drivetrain}
            options={[
              { value: 'mecanum', label: 'Mecanum' },
              { value: 'xdrive', label: 'X-drive' },
              { value: 'swerve', label: 'Swerve' },
              { value: 'tank', label: 'Tank' },
            ]}
            onChange={(v) => {
              setRobot({ drivetrain: v }, newGesture('drivetrain'), { holonomic: v !== 'tank' });
              done();
            }}
          />
          <SwitchRow
            label="Holonomic paths by default"
            checked={project.holonomic}
            hint={project.holonomic ? 'Paths can strafe and turn freely; a path can still override this' : 'Paths face their direction of travel (tank-style)'}
            onChange={(v) => {
              edit((p) => ({ ...p, holonomic: v }), newGesture('holonomic'));
              done();
            }}
          />
          <div className="ab-grid2">
            <NumberField label="Track width" unit="in" value={r.trackWidthIn} min={0} minExclusive max={60} step={0.25} decimals={3} hint="Left to right wheel contact" onChange={(v, g) => setRobot({ trackWidthIn: v! }, g)} onDone={done} />
            <NumberField label="Wheelbase" unit="in" value={r.wheelbaseIn} min={0} minExclusive max={60} step={0.25} decimals={3} hint="Front to back wheel contact" onChange={(v, g) => setRobot({ wheelbaseIn: v! }, g)} onDone={done} />
            <NumberField label="Wheel diameter" unit="in" value={r.wheelDiameterIn} min={0} minExclusive max={12} step={0.1} decimals={3} onChange={(v, g) => setRobot({ wheelDiameterIn: v! }, g)} onDone={done} />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Top speed</legend>
          <Segmented
            label="Max wheel speed from"
            block
            value={r.motor ? 'motor' : 'measured'}
            options={[
              { value: 'motor', label: 'Motor and gearing' },
              { value: 'measured', label: 'Measured speed' },
            ]}
            onChange={(v) => {
              setRobot({ motor: v === 'motor' ? { rpm: 312, gearRatio: 1 } : null }, newGesture('speed-mode'));
              done();
            }}
          />
          {r.motor ? (
            <>
              <div className="ab-grid2">
                <NumberField label="Motor speed" unit="RPM" value={r.motor.rpm} min={0} minExclusive max={10000} step={1} bigStep={100} decimals={1} hint="Free speed" onChange={(v, g) => setRobot({ motor: { ...r.motor!, rpm: v! } }, g)} onDone={done} />
                <NumberField
                  label="Gear ratio"
                  unit=":1"
                  value={r.motor.gearRatio}
                  min={0}
                  minExclusive
                  max={100}
                  step={0.1}
                  decimals={3}
                  hint="Motor turns per wheel turn"
                  onChange={(v, g) => setRobot({ motor: { ...r.motor!, gearRatio: v! } }, g)}
                  onDone={done}
                />
              </div>
              <div className="ab-computed" aria-live="polite">
                <span className="ab-stat-k">Max wheel speed</span>
                <span className="mono">{formatNumber(motorWheelSpeedIn(r.motor.rpm, r.motor.gearRatio, r.wheelDiameterIn), 1)} in/s</span>
              </div>
            </>
          ) : (
            <NumberField className="row" label="Max wheel speed" unit="in/s" value={r.maxWheelSpeedIn} min={0} minExclusive max={500} step={1} decimals={1} hint="Measured at the wheel surface" onChange={(v, g) => setRobot({ maxWheelSpeedIn: v! }, g)} onDone={done} />
          )}
          <p className="hint">
            Physical caps at {Math.round(project.batteryScale * 100)}% battery scale: {formatNumber(physical.velIn, 1)} in/s and {formatNumber(physical.angVelDeg, 0)}°/s turning.
          </p>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Mass</legend>
          <div className="ab-grid2">
            <NumberField label="Mass" unit="lb" value={r.massLb} min={0} minExclusive max={100} step={0.5} decimals={2} onChange={(v, g) => setRobot({ massLb: v! }, g)} onDone={done} />
            <NumberField
              label="Moment of inertia"
              unit="lb·in²"
              value={r.moiLbIn2 ?? null}
              optional
              placeholder="Optional"
              min={0}
              minExclusive
              step={10}
              decimals={1}
              onChange={(v, g) => setRobot({ moiLbIn2: v }, g)}
              onDone={done}
            />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Tracking point</legend>
          <p className="hint">Where the odometry pose is measured, from the frame center (forward and left are positive).</p>
          <div className="ab-grid2">
            <NumberField label="Forward offset" unit="in" value={r.trackingOffset.xIn} min={-30} max={30} step={0.25} decimals={3} onChange={(v, g) => setRobot({ trackingOffset: { ...r.trackingOffset, xIn: v! } }, g)} onDone={done} />
            <NumberField label="Left offset" unit="in" value={r.trackingOffset.yIn} min={-30} max={30} step={0.25} decimals={3} onChange={(v, g) => setRobot({ trackingOffset: { ...r.trackingOffset, yIn: v! } }, g)} onDone={done} />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Mechanism points</legend>
          <p className="hint">Named points (intake, shooter, camera) drawn on the robot; point-towards zones can aim them.</p>
          {r.mechanisms.length === 0 && <p className="ab-empty">No mechanism points yet.</p>}
          <ul className="ab-mech-list">
            {r.mechanisms.map((m, i) => (
              <li key={i} className="ab-mech">
                <div className="ab-mech-head">
                  <TextField
                    label={`Mechanism ${i + 1} name`}
                    value={m.name}
                    validate={(v) => (!v.trim() ? 'Enter a name' : r.mechanisms.some((o, j) => j !== i && o.name === v.trim()) ? 'That name is already used' : null)}
                    onChange={(v, g) => mech(i, { name: v.trim() }, g)}
                    onDone={done}
                  />
                  <button
                    type="button"
                    className="btn ghost icon small"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => {
                      setRobot({ mechanisms: r.mechanisms.filter((_, j) => j !== i) }, newGesture('mech-remove'));
                      done();
                    }}
                  >
                    <span aria-hidden>×</span>
                  </button>
                </div>
                <div className="ab-grid3">
                  <NumberField label="Forward" unit="in" value={m.xIn} min={-40} max={40} step={0.5} decimals={2} onChange={(v, g) => mech(i, { xIn: v! }, g)} onDone={done} />
                  <NumberField label="Left" unit="in" value={m.yIn} min={-40} max={40} step={0.5} decimals={2} onChange={(v, g) => mech(i, { yIn: v! }, g)} onDone={done} />
                  <NumberField label="Facing" unit="°" value={m.headingDeg} min={-180} max={180} step={15} decimals={1} onChange={(v, g) => mech(i, { headingDeg: v! }, g)} onDone={done} />
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              const names = new Set(r.mechanisms.map((m) => m.name));
              const base = ['Intake', 'Shooter', 'Camera'].find((n) => !names.has(n)) ?? `Mechanism ${r.mechanisms.length + 1}`;
              setRobot({ mechanisms: [...r.mechanisms, { name: base, xIn: r.lengthIn / 2, yIn: 0, headingDeg: 0 }] }, newGesture('mech-add'));
              done();
            }}
          >
            <span aria-hidden>+</span> Add mechanism point
          </button>
        </fieldset>
      </div>
      <aside className="ab-ps-diagram" aria-label="Robot diagram">
        <RobotDiagram robot={r} size={260} />
        <ul className="ab-legend">
          <li>
            <span className="ab-lg frame" aria-hidden /> Frame
          </li>
          {r.bumperIn > 0 && (
            <li>
              <span className="ab-lg bumper" aria-hidden /> Bumpers
            </li>
          )}
          <li>
            <span className="ab-lg wheel" aria-hidden /> Wheels
          </li>
          <li>
            <span className="ab-lg track" aria-hidden /> Tracking point
          </li>
          {r.mechanisms.length > 0 && (
            <li>
              <span className="ab-lg mech" aria-hidden /> Mechanisms
            </li>
          )}
        </ul>
        {warnings.map((w) => (
          <Msg key={w} kind="warn">
            {w}
          </Msg>
        ))}
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ constraints

/** How each drivetrain's effective turning radius is measured (matches physicalLimits and KineticProject.effectiveRadiusIn). */
const RADIUS_HINT: Record<DrivetrainType, string> = {
  mecanum: 'Half the track width plus half the wheelbase',
  xdrive: 'From the center to a wheel',
  swerve: 'From the center to a wheel',
  tank: 'Half the track width',
};

/** The drivetrain's name inside a sentence. */
const DRIVETRAIN_IN_TEXT: Record<DrivetrainType, string> = { mecanum: 'mecanum', xdrive: 'X-drive', swerve: 'swerve', tank: 'tank' };

/** "Effective turning radius for mecanum: half the track width plus half the wheelbase." */
function radiusHintText(dt: DrivetrainType): string {
  const h = RADIUS_HINT[dt];
  return `Effective turning radius for ${DRIVETRAIN_IN_TEXT[dt]}: ${h.charAt(0).toLowerCase()}${h.slice(1)}.`;
}

function ConstraintsTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const physical = usePhysical();
  return (
    <div className="ab-ps-cols">
      <div>
        <h3 className="ab-ps-h">Default constraints</h3>
        <p className="hint">Every path uses these unless it sets its own. Constraint zones override them along part of a path.</p>
        <ConstraintsEditor
          label="Default constraints"
          value={project.defaultConstraints}
          physical={physical}
          onChange={(c, g) => edit((p) => ({ ...p, defaultConstraints: c }), g)}
          onDone={done}
        />
      </div>
      <div>
        <h3 className="ab-ps-h">Physical limits</h3>
        <NumberField
          className="row"
          label="Battery-safe scale"
          unit="%"
          value={Math.round(project.batteryScale * 1000) / 10}
          min={50}
          max={100}
          step={1}
          bigStep={5}
          decimals={1}
          slider={{ min: 50, max: 100, step: 1 }}
          hint="Scales the robot's top speed so paths still work on a tired battery"
          onChange={(v, g) => edit((p) => ({ ...p, batteryScale: Math.round(v! * 10) / 1000 }), g)}
          onDone={done}
        />
        <dl className="ab-dl">
          <dt>Max wheel speed</dt>
          <dd className="mono">{formatNumber(project.robot.maxWheelSpeedIn, 1)} in/s</dd>
          <dt>Velocity cap</dt>
          <dd className="mono">{formatNumber(physical.velIn, 1)} in/s</dd>
          <dt>Turning cap</dt>
          <dd className="mono">{formatNumber(physical.angVelDeg, 0)}°/s</dd>
          <dt>Effective turning radius</dt>
          <dd className="mono">{formatNumber(physical.radiusIn, 2)} in</dd>
        </dl>
        <p className="hint">{radiusHintText(project.robot.drivetrain)}</p>
        <p className="hint">The caps come from the robot's wheel speed and size and apply even when a path is unlimited.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ field

function FieldTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const preset = FIELD_PRESETS.find((p) => p.id === project.fieldPreset);
  const presetSized = !!preset && preset.size > 0;
  return (
    <div className="ab-ps-cols">
      <div>
        <h3 className="ab-ps-h">Field</h3>
        <SelectField
          label="Field preset"
          value={preset ? preset.id : project.fieldPreset}
          options={[
            ...FIELD_PRESETS.map((p) => ({ value: p.id, label: p.name })),
            ...(preset ? [] : [{ value: project.fieldPreset, label: `${project.fieldPreset} (not built in)` }]),
          ]}
          hint="Draws the season's field and offers its no-go areas"
          onChange={(id) => {
            const p = FIELD_PRESETS.find((f) => f.id === id);
            edit((pr) => ({ ...pr, fieldPreset: id, ...(p && p.size > 0 ? { fieldSizeIn: p.size, fieldTiles: p.tiles } : {}) }), newGesture('preset'));
            done();
          }}
        />
        <div className="ab-grid2">
          <NumberField
            label="Field size"
            unit="in"
            value={project.fieldSizeIn}
            min={48}
            max={300}
            step={0.5}
            decimals={3}
            disabled={presetSized}
            hint={presetSized ? 'Set by the preset' : 'Wall to wall'}
            onChange={(v, g) => edit((p) => ({ ...p, fieldSizeIn: v! }), g)}
            onDone={done}
          />
          <NumberField
            label="Tiles per side"
            value={project.fieldTiles}
            min={1}
            max={12}
            integer
            step={1}
            decimals={0}
            disabled={presetSized}
            onChange={(v, g) => edit((p) => ({ ...p, fieldTiles: v! }), g)}
            onDone={done}
          />
        </div>
        <Segmented<AutoFrame>
          label="Coordinate frame"
          block
          value={project.frame}
          options={[
            { value: 'pedro', label: 'Corner origin (Pedro)', text: 'Origin in the red audience corner, 0 to the field size' },
            { value: 'ftc', label: 'Center origin (FTC)', text: 'The official FTC frame with the origin at the field center' },
          ]}
          onChange={(v) => {
            edit((p) => changeProjectFrame(p, v), newGesture('frame'));
            done();
          }}
        />
        <p className="hint">No-go areas and linked waypoints are converted. Existing paths keep their own frame; new paths use this one.</p>
        <NumberField
          className="row"
          label="Wall margin"
          unit="in"
          value={project.wallMarginIn}
          min={0}
          max={24}
          step={0.5}
          decimals={2}
          hint="Clearance the robot keeps from the field walls"
          onChange={(v, g) => edit((p) => ({ ...p, wallMarginIn: v! }), g)}
          onDone={done}
        />
      </div>
      <div>
        <h3 className="ab-ps-h">Alliances</h3>
        <Segmented<AllianceColor>
          label="Paths are drawn for"
          block
          value={project.defaultAlliance}
          options={[
            { value: 'red', label: 'Red alliance' },
            { value: 'blue', label: 'Blue alliance' },
          ]}
          onChange={(v) => {
            edit((p) => ({ ...p, defaultAlliance: v }), newGesture('alliance'));
            done();
          }}
        />
        <SelectField
          label="The other alliance's version"
          value={project.allianceFlip}
          options={(Object.keys(ALLIANCE_FLIP_LABELS) as AllianceFlip[]).map((f) => ({ value: f, label: ALLIANCE_FLIP_LABELS[f] }))}
          hint="How paths are flipped for the other alliance; it depends on the season's field"
          onChange={(v) => {
            edit((p) => ({ ...p, allianceFlip: v }), newGesture('flip'));
            done();
          }}
        />
        <Segmented<CollisionMode>
          label="When an auto hits a no-go area on the robot"
          block
          value={project.collisionMode}
          options={[
            { value: 'warn', label: 'Warn and run' },
            { value: 'refuse', label: 'Refuse to start' },
          ]}
          onChange={(v) => {
            edit((p) => ({ ...p, collisionMode: v }), newGesture('collision-mode'));
            done();
          }}
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ controller

function PidRow({ label, unit, value, onChange, onDone }: { label: string; unit: string; value: KPid; onChange(v: KPid, g: string): void; onDone(): void }) {
  return (
    <fieldset className="ab-fs">
      <legend>{label}</legend>
      <p className="hint">{unit}</p>
      <div className="ab-grid3">
        <NumberField label="kP" value={value.kP} min={0} step={0.1} decimals={4} onChange={(v, g) => onChange({ ...value, kP: v! }, g)} onDone={onDone} />
        <NumberField label="kI" value={value.kI} min={0} step={0.01} decimals={4} onChange={(v, g) => onChange({ ...value, kI: v! }, g)} onDone={onDone} />
        <NumberField label="kD" value={value.kD} min={0} step={0.01} decimals={4} onChange={(v, g) => onChange({ ...value, kD: v! }, g)} onDone={onDone} />
      </div>
    </fieldset>
  );
}

/** kStatic cap in volts mode: full power at the nominal 12 V battery (power mode caps it at 1). */
const KSTATIC_MAX_VOLTS = 12;

function ControllerTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const c = project.controller;
  // controller.feedforward.units: 'power' (the default) or 'volts' (the hint and the kStatic cap follow it)
  const volts = c.feedforward.units === 'volts';
  const named = project.namedCommands ?? {};
  const pack = useActiveSeason().pack;
  const [draft, setDraft] = useState('');
  const draftId = useId();
  const setNamed = (name: string, info: KNamedCommandInfo | null, g: string) =>
    edit((p) => {
      const next = { ...(p.namedCommands ?? {}) };
      if (info) next[name] = info;
      else delete next[name];
      return { ...p, namedCommands: next };
    }, g);
  const draftError = !draft.trim() ? null : named[draft.trim()] ? 'That command is already listed' : !/^[\w .:/-]{1,64}$/.test(draft.trim()) ? 'Use letters, digits, spaces, and _ . : / -' : null;
  return (
    <>
      <div className="ab-ps-cols">
        <div>
          <h3 className="ab-ps-h">Path follower defaults</h3>
          <p className="hint">The robot starts with these gains; tune them live on the robot under Auto/Controller.</p>
          <PidRow label="Translation" unit="(in/s) per inch of error" value={c.translation} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, translation: v } }), g)} onDone={done} />
          <PidRow label="Rotation" unit="(rad/s) per radian of error" value={c.rotation} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, rotation: v } }), g)} onDone={done} />
          <fieldset className="ab-fs">
            <legend>Feedforward</legend>
            <p className="hint">
              {volts
                ? 'For KineticMecanum: volts per in/s, per in/s², and the static volts (power = volts / battery volts).'
                : 'For KineticMecanum: motor power per in/s, per in/s², and the static power.'}
            </p>
            <div className="ab-grid3">
              <NumberField label="kV" value={c.feedforward.kV} min={0} step={0.001} decimals={5} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kV: v! } } }), g)} onDone={done} />
              <NumberField label="kA" value={c.feedforward.kA} min={0} step={0.001} decimals={5} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kA: v! } } }), g)} onDone={done} />
              <NumberField label="kStatic" value={c.feedforward.kStatic} min={0} max={volts ? KSTATIC_MAX_VOLTS : 1} step={0.01} decimals={4} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kStatic: v! } } }), g)} onDone={done} />
            </div>
          </fieldset>
        </div>
        <div>
          <h3 className="ab-ps-h">Named commands</h3>
          <p className="hint">
            List the commands your robot code registers to check names while offline. Each one can have a preview time and the game pieces it takes in, puts
            out, and scores; Fill takes pieces in up to the season's possession limit.
          </p>
          {Object.keys(named).length === 0 && <p className="ab-empty">No commands listed.</p>}
          <ul className="ab-named-list">
            {Object.entries(named)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([name, info]) => (
                <NamedCommandItem
                  key={name}
                  name={name}
                  info={info}
                  pack={pack}
                  onChange={(next, g) => setNamed(name, next, g)}
                  onRemove={() => {
                    setNamed(name, null, newGesture('named-remove'));
                    done();
                  }}
                  onDone={done}
                />
              ))}
          </ul>
          <form
            className="ab-named-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() || draftError) return;
              setNamed(draft.trim(), { previewSeconds: 0 }, newGesture('named-add'));
              done();
              setDraft('');
            }}
          >
            <div className="ab-text">
              <label className="ab-field-label" htmlFor={`${draftId}-in`}>
                Command name
              </label>
              <input
                id={`${draftId}-in`}
                className="input small ab-text-input"
                value={draft}
                placeholder="intake"
                maxLength={64}
                spellCheck={false}
                aria-invalid={draftError ? true : undefined}
                aria-describedby={draftError ? `${draftId}-err` : undefined}
                onChange={(e) => setDraft(e.target.value)}
              />
              {draftError && (
                <div id={`${draftId}-err`} className="ab-msg error" role="alert">
                  <span aria-hidden>✕</span>
                  <span>{draftError}</span>
                </div>
              )}
            </div>
            <button type="submit" className="btn small" disabled={!draft.trim() || !!draftError}>
              Add
            </button>
          </form>
        </div>
      </div>
      <ExtensionsSection />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ named commands

type PiecesInMode = 'none' | 'count' | 'fill';

/** Letters, digits, and _ . - (season pack ids), typed when no season pack lists them. */
const PACK_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * A season pack id (a game piece or an achievement): a list of the active pack's entries, or a text field when no pack
 * lists any.  An id the pack does not have stays listed, so it is never changed by opening the dialog.
 */
function PackIdField(p: {
  label: string;
  value: string;
  noneLabel: string;
  entries: { id: string; label: string }[];
  onChange(v: string, g: string): void;
  onDone(): void;
}) {
  if (!p.entries.length)
    return (
      <TextField
        label={p.label}
        value={p.value}
        placeholder={p.noneLabel}
        validate={(v) => (!v.trim() || PACK_ID_RE.test(v.trim()) ? null : 'Use letters, digits, and _ . - (no spaces)')}
        onChange={(v, g) => p.onChange(v.trim(), g)}
        onDone={p.onDone}
      />
    );
  const options = [{ value: '', label: p.noneLabel }, ...p.entries.map((e) => ({ value: e.id, label: e.label }))];
  if (p.value && !p.entries.some((e) => e.id === p.value)) options.push({ value: p.value, label: `${p.value} (not in the season)` });
  return (
    <SelectField
      label={p.label}
      value={p.value}
      options={options}
      onChange={(v) => {
        p.onChange(v, newGesture(`named-${p.label}`));
        p.onDone();
      }}
    />
  );
}

/** One named command: its preview time, the game pieces it takes in and puts out, and what it scores. */
function NamedCommandItem({
  name,
  info,
  pack,
  onChange,
  onRemove,
  onDone,
}: {
  name: string;
  info: KNamedCommandInfo;
  pack: SeasonPack | null;
  onChange(next: KNamedCommandInfo, g: string): void;
  onRemove(): void;
  onDone(): void;
}) {
  const nameId = useId();
  const pin = info.pieces?.in;
  const inMode: PiecesInMode = pin === 'fill' ? 'fill' : typeof pin === 'number' ? 'count' : 'none';
  const elements = (pack?.elements ?? []).map((e) => ({ id: e.id, label: e.label }));
  const achievements = (pack?.achievements ?? []).map((a) => ({ id: a.id, label: a.label }));
  const scores = info.scores;
  return (
    <li className="ab-mech">
      <div className="ab-named">
        <span id={nameId} className="ab-named-name mono truncate" title={name}>
          {name}
        </span>
        <NumberField
          label={`${name} preview time`}
          hideLabel
          unit="s"
          value={info.previewSeconds ?? 0}
          min={0}
          max={30}
          step={0.1}
          decimals={2}
          onChange={(v, g) => onChange({ ...info, previewSeconds: v! }, g)}
          onDone={onDone}
        />
        <button type="button" className="btn ghost icon small" aria-label={`Remove ${name}`} onClick={onRemove}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <div className="ab-grid2" role="group" aria-labelledby={nameId}>
        <SelectField<PiecesInMode>
          label="Takes in"
          value={inMode}
          options={[
            { value: 'none', label: 'No pieces' },
            { value: 'count', label: 'A number of pieces' },
            { value: 'fill', label: 'Fill' },
          ]}
          onChange={(m) => {
            onChange(patchNamedPieces(info, { in: m === 'none' ? undefined : m === 'fill' ? 'fill' : 1 }), newGesture('named-in-mode'));
            onDone();
          }}
        />
        {inMode === 'count' && (
          <NumberField
            label="Pieces in"
            value={typeof pin === 'number' ? pin : 1}
            min={0}
            max={99}
            integer
            step={1}
            decimals={0}
            onChange={(v, g) => onChange(patchNamedPieces(info, { in: v! }), g)}
            onDone={onDone}
          />
        )}
        <NumberField
          label="Pieces out"
          value={info.pieces?.out ?? null}
          optional
          placeholder="None"
          min={0}
          max={99}
          integer
          step={1}
          decimals={0}
          onChange={(v, g) => onChange(patchNamedPieces(info, { out: v ?? undefined }), g)}
          onDone={onDone}
        />
        <PackIdField
          label="Game piece"
          value={info.pieces?.element ?? ''}
          noneLabel="Any game piece"
          entries={elements}
          onChange={(v, g) => onChange(patchNamedPieces(info, { element: v || undefined }), g)}
          onDone={onDone}
        />
        <PackIdField
          label="Scores"
          value={scores?.achievement ?? ''}
          noneLabel="Nothing"
          entries={achievements}
          onChange={(v, g) => onChange(patchNamedScores(info, v ? { achievement: v, target: scores?.target } : null), g)}
          onDone={onDone}
        />
        {scores && (
          <TextField
            label="Target"
            value={scores.target ?? ''}
            placeholder="Optional"
            onChange={(v, g) => onChange(patchNamedScores(info, { achievement: scores.achievement, target: v.trim() }), g)}
            onDone={onDone}
          />
        )}
      </div>
    </li>
  );
}

// ------------------------------------------------------------------------------------------------ extensions
// robot.envelope: which way the box's long side points, the robot height,
// and the parts that reach out of the robot after the start.  A part's reach comes from a robot.mechanisms[] entry (its
// calibration and soft limit, read only here: nothing is copied) or from typed mechanical and software reaches.  The
// live result under the list is practice/legality.ts envelopeCheck, the one R105 function, with the envelope read
// through model.ts robotEnvelope; its words say "risk of" a rule, never "legal".  Lint rows and the Calibrate step open
// the dialog here with the nav param projectSettings: 'extensions'.

type ExtensionSide = KEnvelopeExtension['side'];
const EXTENSION_SIDES: { value: ExtensionSide; label: string }[] = [
  { value: 'front', label: 'Front' },
  { value: 'back', label: 'Back' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'up', label: 'Up' },
];
/** The robot height a new envelope starts with (in): the start size, until the team types its own. */
const NEW_ENVELOPE_HEIGHT_IN = 18;
/** A mechanism unit as a word, for "Inches per ...". */
const UNIT_ONE: Record<string, string> = {
  in: 'inch',
  deg: 'degree',
  rev: 'revolution',
  ticks: 'tick',
};
const inchText = (v: number | null) => (v === null ? 'Not known' : `${formatNumber(v, 2)} in`);

/** The words for one envelope size against its limit: "26 in (limit 24 in)". */
function sizeText(v: number | null, limit: number | undefined): string {
  if (limit === undefined) return inchText(v);
  return v === null ? `Not known (limit ${formatNumber(limit, 2)} in)` : `${formatNumber(v, 2)} in (limit ${formatNumber(limit, 2)} in)`;
}

function ExtensionsSection() {
  const id = useId();
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const pack = useActiveSeason().pack;
  const r = project.robot;
  const env = robotEnvelope(r);
  const foreign = !env && r.envelope != null;
  const box = useMemo(() => envelopeBoxFor(pack), [pack]);
  const result = useMemo(() => envelopeCheck(env, r, r.mechanisms, box), [env, r, box]);
  const headRef = useRef<HTMLHeadingElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  // Opened at Extensions (an envelope row in Rules, or the Calibrate step's link): scroll here and move the focus.
  const wanted = useNav((s) => s.params.projectSettings === 'extensions');
  useEffect(() => {
    if (!wanted) return;
    const h = headRef.current;
    h?.scrollIntoView({ block: 'start' });
    h?.focus();
    useNav.setState((s) => {
      const params = { ...s.params };
      delete params.projectSettings;
      return { params };
    });
  }, [wanted]);

  const setEnvelope = (next: KRobotEnvelope | null, g: string) =>
    edit((p) => {
      const robot: KRobotConfig = { ...p.robot };
      if (next) robot.envelope = next;
      else delete robot.envelope;
      return { ...p, robot };
    }, g);
  const base = (): KRobotEnvelope =>
    env ?? {
      longAxis: 'length',
      heightIn: NEW_ENVELOPE_HEIGHT_IN,
      extensions: [],
    };
  const setExtension = (i: number, x: KEnvelopeExtension, g: string) => {
    const e = base();
    const extensions = e.extensions.slice();
    extensions[i] = x;
    setEnvelope({ ...e, extensions }, g);
  };
  const add = () => {
    const e = base();
    const names = new Set(e.extensions.map((x) => x.name));
    let n = e.extensions.length + 1;
    while (names.has(`Extension ${n}`)) n++;
    setEnvelope(
      {
        ...e,
        extensions: [...e.extensions, { name: `Extension ${n}`, side: 'front' }],
      },
      newGesture('ext-add'),
    );
    done();
  };
  const extensions = env?.extensions ?? [];

  return (
    <section className="ab-env" aria-labelledby={`${id}-h`} data-ab-extensions>
      <h3 id={`${id}-h`} ref={headRef} tabIndex={-1} className="ab-ps-h ab-env-h">
        Extensions
      </h3>
      <p className="hint">
        Parts that reach out of the robot after the start: an arm, a lift, or an intake.{' '}
        {box ? (
          <>
            Kinetic checks them against the {formatNumber(box.shortIn, 2)} × {formatNumber(box.longIn, 2)} in footprint and{' '}
            {formatNumber(box.heightIn, 2)} in height of {box.rule}
            {box.softwareLimitsCount ? '.' : `, from the hard stops. Software stops do not count for ${box.rule}.`}
          </>
        ) : (
          'The season rules have no size limit, so Kinetic only adds up the sizes.'
        )}
      </p>
      {foreign && (
        <div className="ab-env-foreign">
          <Msg kind="warn">The project has an envelope Kinetic cannot read, so it is kept as is and not checked.</Msg>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setEnvelope(base(), newGesture('ext-replace'));
              done();
            }}
          >
            Replace it
          </button>
        </div>
      )}
      {/* an envelope Kinetic cannot read changes only through "Replace it" */}
      {!foreign && (
        <>
          <div className="ab-env-grid">
            <SelectField<KRobotEnvelope['longAxis']>
              label="Long side of the box"
              value={env?.longAxis ?? 'length'}
              options={[
                {
                  value: 'length',
                  label: box ? `Front to back (${formatNumber(box.longIn, 2)} in)` : 'Front to back',
                },
                {
                  value: 'width',
                  label: box ? `Side to side (${formatNumber(box.longIn, 2)} in)` : 'Side to side',
                },
              ]}
              onChange={(v) => {
                setEnvelope({ ...base(), longAxis: v }, newGesture('ext-axis'));
                done();
              }}
            />
            <NumberField
              label="Robot height"
              unit="in"
              value={env?.heightIn ?? null}
              optional={!env}
              placeholder="Not set"
              min={0}
              minExclusive
              max={60}
              step={0.5}
              decimals={2}
              hint="With nothing raised"
              onChange={(v, g) => v !== null && setEnvelope({ ...base(), heightIn: v }, g)}
              onDone={done}
            />
          </div>
          {extensions.length === 0 && <p className="ab-empty">No extensions listed.</p>}
          <ul className="ab-env-list">
            {extensions.map((x, i) => (
              <ExtensionItem
                key={i}
                index={i}
                ext={x}
                all={extensions}
                mechanisms={r.mechanisms}
                box={box}
                onChange={(next, g) => setExtension(i, next, g)}
                onRemove={() => {
                  const e = base();
                  setEnvelope({ ...e, extensions: e.extensions.filter((_, j) => j !== i) }, newGesture('ext-remove'));
                  done();
                  // the removed item took the focus with it: keep it in the section
                  addRef.current?.focus();
                }}
                onDone={done}
              />
            ))}
          </ul>
          <div className="ab-env-actions">
            <button ref={addRef} type="button" className="btn small" onClick={add}>
              <span aria-hidden>+</span> Add extension
            </button>
            {env && (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setEnvelope(null, newGesture('ext-off'));
                  done();
                }}
              >
                Stop checking extensions
              </button>
            )}
          </div>
        </>
      )}
      <EnvelopeResultView result={result} />
    </section>
  );
}

/** One line of the check: a glyph and the words (the glyph is decoration; the words say the state). */
function EnvLine({ kind, children }: { kind: 'warn' | 'ok' | 'info'; children: string }) {
  return (
    <p className={`ab-env-line ${kind}`}>
      <span aria-hidden>{kind === 'warn' ? '⚠' : kind === 'ok' ? '✓' : '?'}</span>
      <span>{children}</span>
    </p>
  );
}

/** The live check under the list: its status line, the three sizes against the box, and the issues the sizes do not say. */
function EnvelopeResultView({ result }: { result: EnvelopeResult }) {
  const kind = result.status === 'risk' ? 'warn' : result.status === 'inside' ? 'ok' : 'info';
  const rows: {
    key: 'length' | 'width' | 'height';
    label: string;
    value: number | null;
    limit: number | undefined;
  }[] = [
    {
      key: 'length',
      label: 'Front to back',
      value: result.lengthIn,
      limit: result.limits?.lengthIn,
    },
    {
      key: 'width',
      label: 'Side to side',
      value: result.widthIn,
      limit: result.limits?.widthIn,
    },
    {
      key: 'height',
      label: 'Height',
      value: result.heightIn,
      limit: result.limits?.heightIn,
    },
  ];
  // an "over" issue is its size row below (with the rule); the others are listed under the sizes
  const notes = result.issues.filter((i) => i.kind !== 'over');
  return (
    <div className="ab-env-result" role="status" aria-live="polite" data-envelope-status={result.status}>
      <EnvLine kind={kind}>{result.text}</EnvLine>
      {(result.status !== 'none' || result.heightIn !== null) && (
        <dl className="ab-env-sizes">
          {rows.map((s) => (
            <div key={s.key} className={result.over[s.key] ? 'over' : undefined}>
              <dt>{s.label}</dt>
              <dd>
                {result.over[s.key] && (
                  <span className="ab-env-over">
                    <span aria-hidden>⚠</span> Over, risk of {result.box?.rule}:{' '}
                  </span>
                )}
                <span className="mono">{sizeText(s.value, s.limit)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {notes.length > 0 && (
        <ul className="ab-env-notes">
          {notes.map((n, i) => (
            <li key={i}>
              <EnvLine kind={n.kind === 'software' ? 'warn' : 'info'}>{n.text}</EnvLine>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One extension: its name and side, where its reach comes from, and that reach (read only for a mechanism). */
function ExtensionItem({
  index,
  ext: x,
  all,
  mechanisms,
  box,
  onChange,
  onRemove,
  onDone,
}: {
  index: number;
  ext: KEnvelopeExtension;
  all: KEnvelopeExtension[];
  mechanisms: KMechanism[];
  box: EnvelopeBox | null;
  onChange(next: KEnvelopeExtension, g: string): void;
  onRemove(): void;
  onDone(): void;
}) {
  const groupId = useId();
  const reach = extensionReach(x, mechanisms, box);
  const mech = x.mechanism ? (mechanisms.find((m) => m.name === x.mechanism) ?? null) : null;
  const units = mech && typeof (mech.kinetic as { units?: unknown } | undefined)?.units === 'string' ? (mech.kinetic as { units: string }).units : null;
  const sourceOptions = [
    { value: '', label: 'Typed reach' },
    ...mechanisms.map((m) => ({
      value: `m:${m.name}`,
      label: `Mechanism: ${m.name}`,
    })),
  ];
  if (x.mechanism && !mech)
    sourceOptions.push({
      value: `m:${x.mechanism}`,
      label: `Mechanism: ${x.mechanism} (not on the robot)`,
    });
  const fromUp = x.side === 'up';
  const reachHint = fromUp ? 'From the floor' : 'Past the bumper';
  const setSource = (v: string) => {
    const next: KEnvelopeExtension = { ...x };
    delete next.mechanism;
    delete next.mechanicalMaxIn;
    delete next.softwareMaxIn;
    delete next.inPerUnit;
    delete next.baseIn;
    if (v.startsWith('m:')) next.mechanism = v.slice(2);
    onChange(next, newGesture('ext-source'));
    onDone();
  };
  const optional = (k: 'mechanicalMaxIn' | 'softwareMaxIn' | 'inPerUnit' | 'baseIn', v: number | null, g: string) => {
    const next: KEnvelopeExtension = { ...x };
    if (v === null) delete next[k];
    else next[k] = v;
    onChange(next, g);
  };
  return (
    <li className="ab-env-item" role="group" aria-labelledby={`${groupId}-t`}>
      <div className="ab-env-head">
        <span id={`${groupId}-t`} className="ab-env-title truncate" title={x.name}>
          Extension {index + 1}: {x.name}
        </span>
        <button type="button" className="btn ghost icon small" aria-label={`Remove extension ${x.name}`} onClick={onRemove}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <div className="ab-env-grid">
        <TextField
          label="Name"
          value={x.name}
          maxLength={64}
          validate={(v) => (!v.trim() ? 'Enter a name' : all.some((o, j) => j !== index && o.name === v.trim()) ? 'That name is already used' : null)}
          onChange={(v, g) => onChange({ ...x, name: v.trim() }, g)}
          onDone={onDone}
        />
        <SelectField<ExtensionSide>
          label="Side"
          value={x.side}
          options={EXTENSION_SIDES}
          onChange={(v) => {
            onChange({ ...x, side: v }, newGesture('ext-side'));
            onDone();
          }}
        />
        <SelectField<string> label="Reach from" value={x.mechanism ? `m:${x.mechanism}` : ''} options={sourceOptions} onChange={setSource} />
      </div>
      {x.mechanism ? (
        <>
          <div className="ab-env-grid">
            {/* a mechanism that already works in inches needs no scale (shown again only to clear an old value) */}
            {(units !== 'in' || x.inPerUnit !== undefined) && (
              <NumberField
                label={`Inches per ${UNIT_ONE[units ?? ''] ?? 'unit'}`}
                value={x.inPerUnit ?? null}
                optional
                placeholder={units === 'in' ? '1' : 'Not set'}
                step={0.01}
                decimals={4}
                onChange={(v, g) => optional('inPerUnit', v, g)}
                onDone={onDone}
              />
            )}
            <NumberField
              label="Reach at zero"
              unit="in"
              value={x.baseIn ?? null}
              optional
              placeholder="0"
              step={0.5}
              decimals={2}
              hint={reachHint}
              onChange={(v, g) => optional('baseIn', v, g)}
              onDone={onDone}
            />
          </div>
          <dl className="ab-env-reach">
            <div>
              <dt>Hard stops</dt>
              <dd>
                <span className="mono">{inchText(reach.mechanicalIn)}</span>
                {reach.mechanicalIn !== null && <span className="ab-env-src"> (from the calibration of {x.mechanism})</span>}
              </dd>
            </div>
            <div>
              <dt>Software stop</dt>
              <dd>
                <span className="mono">{inchText(reach.softwareIn)}</span>
                {reach.softwareIn !== null && <span className="ab-env-src"> (from the soft limit of {x.mechanism})</span>}
              </dd>
            </div>
          </dl>
        </>
      ) : (
        <div className="ab-env-grid">
          <NumberField
            label="Mechanical reach"
            unit="in"
            value={x.mechanicalMaxIn ?? null}
            optional
            placeholder="Not set"
            min={0}
            step={0.5}
            decimals={2}
            hint={`${reachHint}, at the hard stop`}
            onChange={(v, g) => optional('mechanicalMaxIn', v, g)}
            onDone={onDone}
          />
          <NumberField
            label="Software stop"
            unit="in"
            value={x.softwareMaxIn ?? null}
            optional
            placeholder="Not set"
            min={0}
            step={0.5}
            decimals={2}
            hint={`${reachHint}, where the code stops it`}
            onChange={(v, g) => optional('softwareMaxIn', v, g)}
            onDone={onDone}
          />
        </div>
      )}
    </li>
  );
}
