// Mechanisms: set up, check, and tune a lift, arm, turret,
// flywheel, roller, or servo positions, step by step, for any team.
//
// The page shell: the project bar (where the mechanisms are kept, Save), the mechanism cards (status per mechanism:
// Calibrated, Checked, Tuned, Saved, last edited), and for the chosen mechanism the left rail checklist (each step with
// an icon and words: done, needs attention, blocked, to do, skipped, locked), the step body, and the right column with
// the safety card (robot gate, power cap, soft limits, "Robot on blocks / mechanism free"), the always-visible STOP with
// the status line and fault card (tuning/TestControls), and a live readout (position, velocity, applied volts).
// Every step body (Type, Devices, Calibrate, Check, Tune, and
// Save) lives in pages/mechanisms/; tests start only from those steps' cards, never from this shell.
//
// Data: mechanisms live in the Auto Builder's project document (kinetic.project.json, robot.mechanisms[]).  The wizard
// writes only each entry's `kinetic` object, through useAutoBuilder.editProject (one undoable edit per change), and a
// new mechanism is added as an entry at the robot's center.  Save writes the project through autobuilder/files/saveFiles.ts.  The
// wizard state (mechanisms/mechanismStore.ts reducers) reloads from the project whenever the project changes, so an
// Auto Builder undo or a reopened folder shows here at once.
import { useEffect, useId, useMemo, type ReactNode } from 'react';
import { create } from 'zustand';
import { MECHANISM_TUNING_OPMODE, type KMechanism, type KProject } from '@shared/protocol';
import { useAutoBuilder } from '../autobuilder/store';
import { hasUnsavedProject, hasUnsavedWork } from '../autobuilder/files/fileText';
import { lastLocation, locationLabel } from '../autobuilder/files/storageLocation';
import { openLocation, openProjectFolder, openRobot } from '../autobuilder/files/openLocation';
import { saveProject } from '../autobuilder/files/saveFiles';
import { isReplaying, robotRequestsBlocked, useRobot } from '../robot/store';
import { activeOpModeName, useBatteryStatus, useBatteryVolts, useOldSince } from '../robot/selectors';
import { OFF_NOT_RESPONDING } from '../robot/opMode';
import { useNotResponding } from '../robot/reach';
import { HW_PREFIX, useHwMonitor } from '../robot/hw';
import { isTestActive, useTestSession, useTestStartBlocked } from '../robot/testSession';
import { TestControls } from '../tuning/TestControls';
import { useOpModeActions } from '../components/OpModeRunner';
import { LastValues } from '../components/LastValues';
import { askConfirm } from '../components/Modal';
import { notify } from '../components/toast';
import { Icon, type IconName } from '../components/icons';
import { NavIcon } from '../shell/NavIcons';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import { isElectron } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { listText } from '../lib/text';
import {
  MECHANISM_TYPE_LABELS,
  UNIT_NAMES,
  encoderMotor,
  isMotorType,
  isPositionType,
  toV2,
  ticksToUnits,
  type KineticMechanism,
  type MechanismType,
} from '../mechanisms/types';
import { hasErrors, nameProblem, validateMechanism, type Issue } from '../mechanisms/validate';
import {
  DEVICE_FIELD_PATTERN,
  emptyMechanisms,
  findEntry,
  mechanismStatus,
  projectChanges,
  reduceMechanisms,
  statusSummary,
  validateContextFor,
  type MechanismAction,
  type MechanismEntry,
  type MechanismsState,
  type StepState,
} from '../mechanisms/mechanismStore';
import { batteryNote } from './drivetuning/pageState';
import { TypeIcon, TypeStep } from './mechanisms/TypeStep';
import { DevicesStep, type LiveDevices } from './mechanisms/DevicesStep';
import { CalibrateStep } from './mechanisms/CalibrateStep';
import { CheckStep } from './mechanisms/CheckStep';
import { TuneStep } from './mechanisms/TuneStep';
import { useCodeDirections } from './mechanisms/useCodeDirections';
import { SaveStep } from './mechanisms/SaveStep';
import { installUnsavedLeaveGuard } from './mechanisms/leaveGuard';
import { setFreeToMoveHandler } from './mechanisms/TestCard';
import { useGamepadRemote, useRemoteStatus } from '../tuning/useGamepadRemote';
import { useStopOnLeave } from '../tuning/useStopOnLeave';
import { removalNotice, unsavedApplied } from '../mechanisms/ownership';
import { directionStatus } from '../mechanisms/templateWriter';
import './mechanisms/mechanisms.css';

// ------------------------------------------------------------------------------------------------ page state

export type MechStepId = 'type' | 'devices' | 'calibrate' | 'check' | 'tune' | 'save';
const STEP_ORDER: MechStepId[] = ['type', 'devices', 'calibrate', 'check', 'tune', 'save'];
const STEP_LABELS: Record<MechStepId, string> = {
  type: 'Type',
  devices: 'Devices',
  calibrate: 'Calibrate',
  check: 'Check',
  tune: 'Tune',
  save: 'Save',
};

/** A new mechanism before it is created (the Type step's draft). */
interface Draft {
  name: string;
  nameTouched: boolean;
  type: MechanismType | null;
}

interface MechPageState {
  mech: MechanismsState;
  step: MechStepId;
  draft: Draft | null;
  /** Mechanisms this session added to the project (removing their setup removes the entry too). */
  createdHere: string[];
  /** "Robot on blocks / mechanism free", ticked this session, per mechanism. */
  onBlocks: Record<string, boolean>;
}

/** The page's state; kept while other pages are open (it is rebuilt from the project on every project change). */
export const useMechPage = create<MechPageState>(() => ({
  mech: emptyMechanisms(),
  step: 'type',
  draft: null,
  createdHere: [],
  onBlocks: {},
}));

// A test card's "Free to move: start" ticks the Safety card's "Robot on blocks / mechanism free to move";
// the tick lives here, so Test Day's mechanism checks share it.
setFreeToMoveHandler((name) => useMechPage.setState((s) => ({ onBlocks: { ...s.onBlocks, [name]: true } })));

const nowIso = () => new Date().toISOString();
const projectMechanisms = (p: KProject = useAutoBuilder.getState().project): KMechanism[] => p.robot?.mechanisms ?? [];

/** Reloads the wizard from the project (keeps this session's flags and the selection by name). */
function loadFromProject() {
  const mechanisms = projectMechanisms().map((m) => ({ name: m.name, kinetic: m.kinetic }));
  useMechPage.setState((s) => ({ mech: reduceMechanisms(s.mech, { type: 'load', mechanisms }) }));
}
loadFromProject();
useAutoBuilder.subscribe((s, prev) => {
  if (s.project.robot?.mechanisms !== prev.project.robot?.mechanisms) loadFromProject();
});

/** Writes each changed `kinetic` into the project (an entry the project lacks is added at the robot's center). */
function writeChanges(state: MechanismsState, gesture?: string): MechanismsState {
  const changes = projectChanges(state);
  if (!changes.length) return state;
  const written = reduceMechanisms(state, { type: 'markWritten' });
  useMechPage.setState({ mech: written });
  useAutoBuilder.getState().editProject(
    (p) => {
      let mechanisms = projectMechanisms(p);
      for (const c of changes) {
        const i = mechanisms.findIndex((m) => m.name === c.name);
        if (i >= 0) {
          const next: KMechanism = { ...mechanisms[i] };
          if (c.kinetic) next.kinetic = c.kinetic;
          else delete next.kinetic;
          mechanisms = mechanisms.map((m, j) => (j === i ? next : m));
        } else if (c.kinetic) {
          mechanisms = [...mechanisms, { name: c.name, xIn: 0, yIn: 0, headingDeg: 0, kinetic: c.kinetic }];
        }
      }
      return { ...p, robot: { ...p.robot, mechanisms } };
    },
    gesture ? { gesture } : undefined,
  );
  return written;
}

/** Ends a per-keystroke edit when its field loses focus, so the next typing is a separate undo step. */
const endEditGesture = () => useAutoBuilder.getState().endGesture('project');

/** Runs one wizard action and writes what it changed into the project. */
export function mechDispatch(action: MechanismAction, gesture?: string) {
  const next = reduceMechanisms(useMechPage.getState().mech, action);
  useMechPage.setState({ mech: next });
  writeChanges(next, gesture);
}

function goStep(step: MechStepId) {
  useMechPage.setState({ step });
}

function selectMechanism(name: string) {
  const s = useMechPage.getState();
  const e = findEntry(s.mech, name);
  useMechPage.setState({ draft: null, step: e?.kinetic ? s.step : 'type' });
  mechDispatch({ type: 'select', name });
}

/** A mechanism type as a noun with its article, for sentences: "an arm", "a servo". */
const TYPE_WITH_ARTICLE: Record<MechanismType, string> = {
  lift: 'a lift',
  arm: 'an arm',
  turret: 'a turret',
  flywheel: 'a flywheel',
  roller: 'a roller',
  servo: 'a servo',
};

/** A free name for a new mechanism of a type: "Lift", then "Lift2", ... (letters only, so it is a Java name). */
function freeName(type: MechanismType): string {
  const base = MECHANISM_TYPE_LABELS[type].split(' ')[0];
  const taken = new Set(useMechPage.getState().mech.entries.map((e) => e.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`.toLowerCase())) return `${base}${i}`;
}

function startDraft() {
  useMechPage.setState({ draft: { name: '', nameTouched: false, type: null }, step: 'type' });
  mechDispatch({ type: 'select', name: null });
}

function draftNameProblem(d: Draft, entries: readonly MechanismEntry[]): string | null {
  const p = nameProblem(d.name);
  if (p) return p;
  const same = entries.find((e) => e.name.toLowerCase() === d.name.toLowerCase());
  if (same && (same.kinetic || same.unreadable || same.name !== d.name)) {
    return `Another mechanism is already named "${same.name}" (names must differ by more than capital letters).`;
  }
  return null;
}

function createFromDraft() {
  const { draft, mech } = useMechPage.getState();
  if (!draft?.type || draftNameProblem(draft, mech.entries)) return;
  const name = draft.name;
  const existed = mech.entries.some((e) => e.name === name);
  useMechPage.setState((s) => ({ draft: null, step: 'devices', createdHere: existed ? s.createdHere : [...s.createdHere, name] }));
  mechDispatch({ type: 'setUp', name, mechType: draft.type, at: nowIso() });
}

/** Renames a mechanism in the wizard and in the project.  Returns why it was refused, or null. */
function renameMechanism(from: string, to: string): string | null {
  if (from === to) return null;
  const problem = nameProblem(to);
  if (problem) return problem;
  const { mech } = useMechPage.getState();
  if (mech.entries.some((e) => e.name !== from && e.name.toLowerCase() === to.toLowerCase())) {
    return `Another mechanism is already named "${to}".`;
  }
  useMechPage.setState((s) => ({
    mech: reduceMechanisms(s.mech, { type: 'rename', from, to }),
    createdHere: s.createdHere.map((n) => (n === from ? to : n)),
    onBlocks: Object.fromEntries(Object.entries(s.onBlocks).map(([k, v]) => [k === from ? to : k, v])),
  }));
  useAutoBuilder.getState().editProject((p) => ({
    ...p,
    robot: { ...p.robot, mechanisms: projectMechanisms(p).map((m) => (m.name === from ? { ...m, name: to } : m)) },
  }));
  return null;
}

async function removeSetup(name: string) {
  const created = useMechPage.getState().createdHere.includes(name);
  const code = removalNotice(name, findEntry(useMechPage.getState().mech, name)?.kinetic ?? null).text;
  const ok = await askConfirm({
    title: `Remove the setup of ${name}?`,
    message: created
      ? `${name} and its setup are removed from the project. ${code}`
      : `Its devices, calibration, gains, and setpoints are removed from the project. ${name} stays in the Auto Builder's robot. ${code}`,
    okLabel: 'Remove setup',
    danger: true,
  });
  if (!ok) return;
  if (created) {
    useMechPage.setState((s) => ({ createdHere: s.createdHere.filter((n) => n !== name), step: 'type' }));
    mechDispatch({ type: 'select', name: null });
    useAutoBuilder.getState().editProject((p) => ({
      ...p,
      robot: { ...p.robot, mechanisms: projectMechanisms(p).filter((m) => m.name !== name) },
    }));
    return;
  }
  useMechPage.setState({ step: 'type' });
  mechDispatch({ type: 'clearSetup', name });
}

// ------------------------------------------------------------------------------------------------ project (save)

// Save writes kinetic.project.json alone through autobuilder/files/saveFiles.ts saveProject() (the Auto Builder's other unsaved files
// are left alone; with nothing open yet it asks where to put the project, as the Auto Builder's Save does), then brings
// the robot sync up to date.  The Save step uses the same call after it writes the code.

/** Rule 10: leaving the page with gains applied on the robot and not saved asks first. */
installUnsavedLeaveGuard(() => unsavedApplied(useMechPage.getState().mech.entries));

/** Opens the last project folder once per app session, as the Auto Builder does (never over unsaved work). */
let triedRestore = false;
function useRestoreProject() {
  useEffect(() => {
    if (triedRestore) return;
    triedRestore = true;
    const s = useAutoBuilder.getState();
    if (s.location.kind !== 'none' || Object.keys(s.files).length || hasUnsavedWork(s)) return;
    const last = lastLocation();
    if (last?.kind === 'project' && isElectron) void openLocation(last, { skipConfirm: true, quiet: true });
  }, []);
}

function ProjectBar() {
  const location = useAutoBuilder((s) => s.location);
  const dirty = useAutoBuilder(hasUnsavedProject); // the same rule the leave and open guards use
  const busy = useAutoBuilder((s) => s.busy);
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const none = location.kind === 'none';
  const hasAny = useAutoBuilder((s) => (s.project.robot.mechanisms?.length ?? 0) > 0);
  const nothing = none && !dirty && !hasAny;
  return (
    <section className="mx-project" aria-label="Where the mechanisms are kept">
      <span className="mx-project-icon" aria-hidden>
        <Icon name="file" size={18} />
      </span>
      <div className="mx-project-text">
        <p className="mx-project-title">
          {nothing ? 'No project open' : none ? 'Not saved yet' : location.kind === 'robot' ? 'kinetic.project.json on the robot' : 'kinetic.project.json'}
          {dirty && <span className="badge warn mx-project-badge">Unsaved changes</span>}
        </p>
        <p className="mx-project-where" title={none ? undefined : locationLabel(location)}>
          {none
            ? isElectron
              ? "Mechanisms are saved in kinetic.project.json with your autos. Open your project folder, or the robot's copy, to see the ones set up before."
              : 'Mechanisms are saved in kinetic.project.json with your autos. Open it from the robot to see the ones set up before.'
            : location.kind === 'project'
              ? locationLabel(location)
              : 'Saved with the autos on the robot.'}
        </p>
      </div>
      <div className="mx-project-actions">
        {none && isElectron && (
          <button type="button" className="btn small" onClick={() => void openProjectFolder()} disabled={!!busy}>
            <Icon name="folder" size={14} /> Open project folder
          </button>
        )}
        {none && connected && (
          <button type="button" className="btn small" onClick={() => void openRobot()} disabled={!!busy}>
            <Icon name="robot" size={14} /> Open from the robot
          </button>
        )}
        <button type="button" className="btn small" onClick={() => navigate('autobuilder')} title="The autos in the same project">
          <NavIcon id="autobuilder" size={14} /> Open Auto Builder
        </button>
        <button
          type="button"
          className={`btn primary small${busy ? ' busy' : ''}`}
          onClick={() => {
            if (!busy) void saveProject();
          }}
          disabled={nothing || (!dirty && !none)}
          // Not `disabled` while busy: the question it can ask gives the focus back to it.
          aria-disabled={!!busy || undefined}
          title={nothing ? 'Nothing to save yet: add a mechanism first' : 'Write kinetic.project.json (the mechanisms and the rest of the Auto Builder project settings)'}
          data-mech-save
        >
          <LineIcon className="mx-ic" d={LINE_ICONS.save} size={14} />
          Save
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ live devices

/** The robot's configured devices by kind, or null when not connected (one memoized object per devices message). */
function useLiveDevices(): LiveDevices | null {
  const devices = useRobot((s) => (s.status === 'connected' && s.source === 'live' ? s.devices : null));
  return useMemo(() => {
    if (!devices) return null;
    const of = (...types: string[]) => devices.devices.filter((d) => types.includes(d.type)).map((d) => d.name);
    return {
      motors: of('DcMotor'),
      servos: of('Servo'),
      crServos: of('CRServo'),
      digital: of('DigitalChannel', 'TouchSensor'),
      configName: devices.configName ?? null,
    };
  }, [devices]);
}

// ------------------------------------------------------------------------------------------------ rail

type RailState = 'done' | 'warn' | 'block' | 'todo' | 'skipped' | 'locked';
interface RailStep {
  id: MechStepId;
  state: RailState;
  /** One short phrase under the label. */
  text: string;
  /** The full reason (the step body shows it too), for the tooltip. */
  reason?: string;
}

const RAIL_ICON: Record<Exclude<RailState, 'locked'>, IconName> = {
  done: 'check',
  warn: 'alert',
  block: 'stopSign',
  todo: 'clock',
  skipped: 'minus',
};
const RAIL_WORD: Record<RailState, string> = {
  done: 'Done',
  warn: 'Needs a look',
  block: 'Blocked',
  todo: 'To do',
  skipped: 'Not needed',
  locked: 'Pick a type first',
};

/** Validation fields the Type step shows (the name's own problem shows under the name field). */
const TYPE_FIELDS = new Set(['name', 'type', 'units', 'gains.gravity']);
/** Validation fields the Devices step shows (servoRange belongs to Calibrate). */
const DEVICE_FIELDS = DEVICE_FIELD_PATTERN;
const firstOf = (list: Issue[], level: Issue['level']) => list.find((i) => i.level === level)?.message ?? null;

function fromStatus(st: StepState): RailState {
  return st === 'done' ? 'done' : st === 'skipped' ? 'skipped' : 'todo';
}

function railSteps(entry: MechanismEntry | null, issues: Issue[], directions: string | null = null): RailStep[] {
  const m = entry?.kinetic ?? null;
  if (!m) {
    return STEP_ORDER.map((id) =>
      id === 'type' ? { id, state: 'todo', text: RAIL_WORD.todo } : { id, state: 'locked', text: RAIL_WORD.locked },
    );
  }
  const st = mechanismStatus(entry!);
  const nameIssues = issues.filter((i) => TYPE_FIELDS.has(i.field));
  const deviceIssues = issues.filter((i) => DEVICE_FIELDS.test(i.field));
  const noDevices = m.type === 'servo' ? !m.servo : m.motors.length === 0;
  const pick = (id: MechStepId, list: Issue[], fallback: RailState): RailStep => {
    const err = firstOf(list, 'error');
    const warn = firstOf(list, 'warning');
    if (err) return { id, state: 'block', text: RAIL_WORD.block, reason: err };
    if (fallback === 'done' && warn) return { id, state: 'warn', text: RAIL_WORD.warn, reason: warn };
    return { id, state: fallback, text: fallback === 'skipped' ? `Not needed for ${TYPE_WITH_ARTICLE[m.type]}` : RAIL_WORD[fallback] };
  };
  return [
    pick('type', nameIssues, 'done'),
    noDevices ? { id: 'devices', state: 'todo', text: RAIL_WORD.todo } : pick('devices', deviceIssues, 'done'),
    { id: 'calibrate', state: fromStatus(st.calibrated), text: st.calibrated === 'skipped' ? `Not needed for ${TYPE_WITH_ARTICLE[m.type]}` : RAIL_WORD[fromStatus(st.calibrated)] },
    st.checked === 'done' && directions
      ? { id: 'check', state: 'warn', text: directionStatus(directions), reason: directions }
      : { id: 'check', state: fromStatus(st.checked), text: RAIL_WORD[fromStatus(st.checked)] },
    { id: 'tune', state: fromStatus(st.tuned), text: st.tuned === 'skipped' ? 'Not needed for a roller' : RAIL_WORD[fromStatus(st.tuned)] },
    {
      id: 'save',
      state: st.unsavedGains.length ? 'warn' : fromStatus(st.saved),
      text: st.unsavedGains.length ? `Not saved: ${listText(st.unsavedGains)}` : RAIL_WORD[fromStatus(st.saved)],
    },
  ];
}

function Rail({ steps, current }: { steps: RailStep[]; current: MechStepId }) {
  return (
    <nav className="mx-rail" aria-label="Setup steps">
      <ol className="mx-rail-list">
        {steps.map((s, i) => {
          const on = s.id === current;
          const locked = s.state === 'locked';
          return (
            <li key={s.id}>
              <button
                type="button"
                className={`mx-rail-step mx-rail-${s.state}${on ? ' mx-rail-current' : ''}`}
                aria-current={on ? 'step' : undefined}
                aria-disabled={locked || undefined}
                data-mech-step={s.id}
                title={`${STEP_LABELS[s.id]}: ${s.reason ?? s.text}`}
                onClick={() => {
                  if (!locked) goStep(s.id);
                }}
              >
                <span className="mx-rail-icon" aria-hidden>
                  {locked ? <LineIcon className="mx-ic" d={LINE_ICONS.lock} size={14} /> : <Icon name={RAIL_ICON[s.state as Exclude<RailState, 'locked'>]} size={14} />}
                </span>
                <span className="mx-rail-text">
                  <span className="mx-rail-label">
                    {i + 1}. {STEP_LABELS[s.id]}
                  </span>
                  <span className="mx-rail-state">
                    {s.text}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ------------------------------------------------------------------------------------------------ cards

function CardStatus({ entry }: { entry: MechanismEntry }) {
  const kinetic = useMemo(() => (entry.kinetic ? toV2(entry.kinetic) : null), [entry.kinetic]);
  const { warning } = useCodeDirections(entry.name, kinetic);
  const st = mechanismStatus(entry);
  return <>{st.checked === 'done' && warning ? directionStatus(warning) : statusSummary(st)}</>;
}

function MechanismCards({ entries, selected, drafting }: { entries: MechanismEntry[]; selected: string | null; drafting: boolean }) {
  // With no mechanisms yet, the empty state below has the New mechanism button: no second one up here until a draft starts.
  if (!entries.length && !drafting) return null;
  return (
    <section className="mx-cards" aria-label="Mechanisms">
      <ul className="mx-card-list">
        {entries.map((e) => {
          const st = mechanismStatus(e);
          const on = !drafting && e.name === selected;
          const type = e.kinetic?.type ?? null;
          return (
            <li key={e.name}>
              <button
                type="button"
                className={`mx-mech${on ? ' mx-mech-on' : ''}`}
                aria-pressed={on}
                data-mech-card={e.name}
                onClick={() => selectMechanism(e.name)}
              >
                <span className="mx-mech-icon" aria-hidden>
                  {type ? <TypeIcon type={type} size={20} /> : <Icon name={e.unreadable ? 'alert' : 'plus'} size={18} />}
                </span>
                <span className="mx-mech-text">
                  <span className="mx-mech-name">{e.name}</span>
                  <span className="mx-mech-type">{e.unreadable ? 'Setup from a newer Kinetic' : type ? MECHANISM_TYPE_LABELS[type] : 'Not set up'}</span>
                  <span className="mx-mech-status">{e.unreadable ? 'Kept as it is' : <CardStatus entry={e} />}</span>
                  {st.lastEdited && <span className="mx-mech-date">Edited {formatDate(st.lastEdited)}</span>}
                </span>
              </button>
            </li>
          );
        })}
        <li>
          <button type="button" className={`mx-mech mx-mech-new${drafting ? ' mx-mech-on' : ''}`} aria-pressed={drafting} onClick={startDraft} data-mech-new>
            <span className="mx-mech-icon" aria-hidden>
              <Icon name="plus" size={18} />
            </span>
            <span className="mx-mech-text">
              <span className="mx-mech-name">New mechanism</span>
              <span className="mx-mech-type">Lift, arm, turret, flywheel, roller, or servo</span>
            </span>
          </button>
        </li>
      </ul>
    </section>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// ------------------------------------------------------------------------------------------------ safety column

function useTuningOpMode(): { listed: boolean; ready: boolean; other: string | null } {
  const active = useRobot((s) => activeOpModeName(s.opModeState));
  const listed = useRobot((s) => s.opModes.some((o) => o.name === MECHANISM_TUNING_OPMODE));
  return { listed, ready: active === MECHANISM_TUNING_OPMODE, other: active && active !== MECHANISM_TUNING_OPMODE ? active : null };
}

const CHECK_ICON = { ok: LINE_ICONS.check, warn: LINE_ICONS.warn, block: LINE_ICONS.warn, unknown: LINE_ICONS.info } as const;

function SafetyCheck({ level, children }: { level: keyof typeof CHECK_ICON; children: ReactNode }) {
  return (
    <li className={`mx-check-line mx-check-${level}`}>
      <LineIcon className="mx-ic" d={CHECK_ICON[level]} size={16} />
      <span>{children}</span>
    </li>
  );
}

function SafetyColumn({ name, kinetic }: { name: string | null; kinetic: KineticMechanism | null }) {
  const titleId = useId();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const competition = useRobot((s) => robotRequestsBlocked(s));
  const replay = useRobot((s) => s.source === 'replay') || isReplaying();
  const power = useBatteryStatus();
  const simulator = useRobot((s) => !!s.hello?.robot?.sim);
  const op = useTuningOpMode();
  const quiet = useNotResponding();
  const { busy, act } = useOpModeActions();
  const testsBlocked = useTestStartBlocked('mechanism');
  const onBlocks = useMechPage((s) => (name ? !!s.onBlocks[name] : false));
  const battery = batteryNote(connected ? power?.volts : undefined, power?.status);
  const position = kinetic ? isPositionType(kinetic.type) : false;
  const limits = kinetic?.limits ?? null;
  // The gamepad remote's chip lives here, on the status column, never on a test card.
  const remote = useRemoteStatus();

  return (
    <aside className="mx-side" aria-labelledby={titleId}>
      <section className="mx-safety panel">
        <h2 id={titleId} className="mx-side-title">
          Safety
        </h2>
        <ul className="mx-checks">
          <SafetyCheck level={competition ? 'block' : 'ok'}>{competition ? 'Competition mode is on: no tests.' : 'Competition mode is off.'}</SafetyCheck>
          <SafetyCheck level={connected && !replay ? 'ok' : 'block'}>
            {replay ? 'Replay: tests need the live robot.' : connected ? 'Connected to the robot.' : 'Not connected to the robot.'}
          </SafetyCheck>
          <SafetyCheck level={op.ready ? 'ok' : 'warn'}>
            {op.ready
              ? `${MECHANISM_TUNING_OPMODE} is ready.`
              : op.other
                ? `${op.other} is running. Stop it, then INIT ${MECHANISM_TUNING_OPMODE}.`
                : connected && !op.listed
                  ? simulator
                    ? 'This simulator cannot run mechanism tests. See Mechanisms in Help.'
                    : `The robot code does not list ${MECHANISM_TUNING_OPMODE}. Update the Kinetic library.`
                  : connected
                    ? `${MECHANISM_TUNING_OPMODE} is not in INIT.`
                    : `Tests need ${MECHANISM_TUNING_OPMODE} in INIT.`}
          </SafetyCheck>
          {connected && <SafetyCheck level={battery.level}>{battery.text}</SafetyCheck>}
          {remote.chip && <SafetyCheck level={remote.ready ? 'ok' : 'unknown'}>{remote.chip}</SafetyCheck>}
        </ul>
        {connected && op.listed && !op.ready && !op.other && !competition && (
          <button
            type="button"
            className="btn small mx-init"
            disabled={quiet || !!busy}
            onClick={() => void act('init', MECHANISM_TUNING_OPMODE)}
            title={quiet ? OFF_NOT_RESPONDING : `INIT "${MECHANISM_TUNING_OPMODE}" on the robot`}
          >
            <LineIcon className="mx-ic" d={LINE_ICONS.power} size={14} />
            {busy === 'init' ? 'Starting INIT…' : 'INIT Mechanism Tuning'}
          </button>
        )}
        {op.other && (
          <button type="button" className="btn small mx-init" onClick={() => navigate('driver')} title="OpMode Control: choose, INIT, START, and STOP OpModes">
            <Icon name="play" size={14} /> Open OpMode Control
          </button>
        )}
        {kinetic && (
          <dl className="mx-limits">
            <div>
              <dt>Power cap</dt>
              <dd>{limits ? `${Math.round(limits.maxPower * 100)}% of full power` : 'Set in Calibrate'}</dd>
            </div>
            {position && (
              <div>
                <dt>Soft limits</dt>
                <dd>{limits ? `${fmtNum(limits.min)} to ${fmtNum(limits.max)} ${kinetic.units}` : 'Set in Calibrate'}</dd>
              </div>
            )}
          </dl>
        )}
        {name && kinetic && kinetic.type !== 'servo' && (
          <label className="mx-checkline">
            <input
              type="checkbox"
              checked={onBlocks}
              data-mech-blocks
              onChange={(e) => useMechPage.setState((s) => ({ onBlocks: { ...s.onBlocks, [name]: e.target.checked } }))}
            />
            <span>Robot on blocks / mechanism free to move</span>
          </label>
        )}
        {testsBlocked && connected && <p className="mx-note mx-side-note">{testsBlocked}</p>}
      </section>
      <TestControls />
      {kinetic && <Readout name={name} kinetic={kinetic} />}
      {/* The live readout is the column's last block. */}
    </aside>
  );
}

const fmtNum = (x: number, d = 2) => (Number.isFinite(x) ? String(Number(x.toFixed(d))) : '—');

/** The hardware monitor's topics that the Live card shows (none for a servo, which has no Live card). */
function readoutTopics(kinetic: KineticMechanism | null): string[] {
  const enc = kinetic && kinetic.type !== 'servo' ? (encoderMotor(kinetic)?.name ?? kinetic.motors[0]?.name) : null;
  return enc ? ['position', 'velocity', 'power'].map((r) => `${HW_PREFIX}${enc}/${r}`) : [];
}

/** Position, velocity, and applied volts: from the running test of this mechanism, else from the hardware monitor. */
function Readout({ name, kinetic }: { name: string | null; kinetic: KineticMechanism }) {
  const enc = encoderMotor(kinetic)?.name ?? kinetic.motors[0]?.name ?? null;
  const testing = useTestSession((s) => isTestActive(s) && s.target?.kind === 'mechanism' && s.target.group === name);
  const tv = useTestSession((s) => s.values);
  const hwPos = useRobot((s) => (enc ? s.values[`${HW_PREFIX}${enc}/position`] : undefined));
  const hwVel = useRobot((s) => (enc ? s.values[`${HW_PREFIX}${enc}/velocity`] : undefined));
  const hwPower = useRobot((s) => (enc ? s.values[`${HW_PREFIX}${enc}/power`] : undefined));
  const volts = useBatteryVolts();
  const old = useOldSince(readoutTopics(kinetic)) != null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const pos = testing ? num(tv.positionTicks) : num(hwPos);
  const vel = testing ? num(tv.velocityTps) : num(hwVel);
  const power = testing ? num(tv.power) : num(hwPower);
  const applied = testing && num(tv.appliedVolts) !== undefined ? num(tv.appliedVolts) : power !== undefined && volts !== undefined ? power * volts : undefined;
  const scale = (ticks: number) => {
    const u = ticksToUnits(kinetic, ticks);
    return u == null || kinetic.units === 'ticks' ? '' : ` (${fmtNum(u)} ${kinetic.units})`;
  };
  const speed = (tps: number) => {
    if (!kinetic.ticksPerUnit || kinetic.units === 'ticks') return '';
    return ` (${fmtNum(tps / kinetic.ticksPerUnit)} ${kinetic.units}/s)`;
  };
  const any = pos !== undefined || vel !== undefined || applied !== undefined;
  if (kinetic.type === 'servo') return null;
  return (
    <section className="mx-readout panel" aria-label="Live readings">
      <h2 className="mx-side-title">Live</h2>
      <dl className={`mx-readout-list ${old ? 'is-old' : ''}`}>
        <div>
          <dt>Position</dt>
          <dd className="mono">{pos === undefined ? '—' : `${fmtNum(pos, 0)} ticks${scale(pos)}`}</dd>
        </div>
        <div>
          <dt>Velocity</dt>
          <dd className="mono">{vel === undefined ? '—' : `${fmtNum(vel, 0)} ticks/s${speed(vel)}`}</dd>
        </div>
        <div>
          <dt>Applied volts</dt>
          <dd className="mono">{applied === undefined ? '—' : `${fmtNum(applied)} V`}</dd>
        </div>
      </dl>
      {!any && (
        <p className="mx-note">
          {enc
            ? `Readings of ${enc} show here while the robot is connected.`
            : kinetic.motors.length
              ? 'Name the motors in Devices to see their readings here.'
              : 'Add a motor in Devices to see its readings here.'}
        </p>
      )}
    </section>
  );
}

/** While a motor mechanism is open and the robot is connected, the hardware monitor sends its readings. */
function useMonitorWhileOpen(on: boolean) {
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live' && !!s.hello);
  useEffect(() => {
    if (!on || !connected) return;
    void useHwMonitor.getState().request('mechanisms', { scope: 'all', hz: 10 });
    return () => {
      void useHwMonitor.getState().request('mechanisms', null);
    };
  }, [on, connected]);
}


// ------------------------------------------------------------------------------------------------ page

function StepFooter({ step, canNext, extra }: { step: MechStepId; canNext: boolean; extra?: ReactNode }) {
  const i = STEP_ORDER.indexOf(step);
  const prev = i > 0 ? STEP_ORDER[i - 1] : null;
  const next = i < STEP_ORDER.length - 1 ? STEP_ORDER[i + 1] : null;
  return (
    <>
      {extra}
      {prev && (
        <button type="button" className="btn small" onClick={() => goStep(prev)}>
          <Icon name="arrowLeft" size={14} /> {STEP_LABELS[prev]}
        </button>
      )}
      {next && (
        <button type="button" className="btn primary small" disabled={!canNext} onClick={() => goStep(next)} data-mech-next>
          Next: {STEP_LABELS[next]} <Icon name="arrowRight" size={14} />
        </button>
      )}
    </>
  );
}

export default function MechanismsPage() {
  const page = useMechPage((s) => s);
  const live = useLiveDevices();
  useRestoreProject();
  // One person: the gamepad remote (one lease for the page), and leaving the page stops
  // a running mechanism test.
  useGamepadRemote();
  useStopOnLeave('mechanism');
  const { mech, draft, step } = page;
  const entry = draft ? null : findEntry(mech, mech.selected);
  const kinetic = useMemo(() => (entry?.kinetic ? toV2(entry.kinetic) : null), [entry?.kinetic]);
  useMonitorWhileOpen(!!kinetic && isMotorType(kinetic.type));
  const oldAt = useOldSince(readoutTopics(kinetic));

  const issues = useMemo(() => {
    if (!entry || !kinetic) return [] as Issue[];
    const ctx = { ...validateContextFor(mech, entry.name), live, session: null };
    return validateMechanism(entry.name, kinetic, ctx);
  }, [entry, kinetic, mech, live]);

  const directions = useCodeDirections(entry?.name ?? '', kinetic);
  const rail = railSteps(entry, issues, directions.warning);
  const shown: MechStepId = entry && !entry.kinetic ? 'type' : step;
  const edit = (patch: Partial<KineticMechanism>, gesture?: string) => {
    if (!entry) return;
    mechDispatch({ type: 'edit', name: entry.name, patch, at: nowIso() }, gesture ? `mech:${entry.name}:${gesture}` : undefined);
  };

  const changeType = async (t: MechanismType) => {
    if (!entry) return;
    if (!entry.kinetic) {
      useMechPage.setState({ step: 'devices' });
      mechDispatch({ type: 'setUp', name: entry.name, mechType: t, at: nowIso() });
      return;
    }
    if (entry.kinetic.type === t) return;
    const k = entry.kinetic;
    // anything the new type would not keep (setType starts from a fresh setup; motors carry over between motor types)
    const physics = k.physics as (Partial<KineticMechanism['physics']> & { motorOther?: unknown }) | undefined;
    const keepsMotors = isMotorType(t) && isMotorType(k.type);
    const loses =
      !!k.calibration ||
      k.setpoints.length > 0 ||
      k.gains.source !== 'default' ||
      !!k.limits ||
      (!keepsMotors && (!!physics?.motor || !!physics?.motorOther)) ||
      !!k.servo ||
      !!k.feed ||
      (!keepsMotors && k.motors.length > 0);
    if (loses) {
      const ok = await askConfirm({
        title: `Make ${entry.name} ${TYPE_WITH_ARTICLE[t]}?`,
        message: `Its calibration, soft limits, gains, setpoints, units, ${keepsMotors ? '' : 'motor model, '}and servo or feed device are cleared, because they were set for ${TYPE_WITH_ARTICLE[k.type]}.${k.motors.length ? (keepsMotors ? ' The motors, motor model, gearing, and spool stay.' : ' The motors are cleared too.') : ''}${isPositionType(t) && k.limitSwitch ? ' The limit switch stays.' : ''}`,
        okLabel: 'Change the type',
        danger: true,
      });
      if (!ok) return;
    }
    mechDispatch({ type: 'setType', name: entry.name, mechType: t, at: nowIso() });
  };

  /** The Type step's units and gravity edits: new units clear what was measured in the old ones, so that asks first. */
  const editTypeStep = async (patch: Partial<KineticMechanism>) => {
    if (!entry || !kinetic) return;
    if (patch.units && patch.units !== kinetic.units) {
      const g = kinetic.gains;
      const measured =
        !!kinetic.limits || !!kinetic.profile || kinetic.setpoints.length > 0 || [g.kP, g.kI, g.kD, g.kV, g.kA].some((v) => v !== 0);
      if (measured) {
        const ok = await askConfirm({
          title: `Measure ${entry.name} in ${UNIT_NAMES[patch.units]}?`,
          message: `Its soft limits, motion profile, setpoints, and tuned gains (kP, kI, kD, kV, and kA) are cleared, because they are in ${UNIT_NAMES[kinetic.units]}. Calibrate measures the travel again in the new units.`,
          okLabel: 'Change the units',
          danger: true,
        });
        if (!ok) return;
      }
    }
    edit(patch);
  };

  let body: ReactNode = null;
  if (draft) {
    const problem = draftNameProblem(draft, mech.entries);
    body = (
      <TypeStep
        name={draft.name}
        nameProblem={draft.nameTouched || draft.name ? problem : null}
        nameMode="draft"
        onName={(name) => useMechPage.setState((s) => ({ draft: s.draft ? { ...s.draft, name, nameTouched: true } : s.draft }))}
        type={draft.type}
        onType={(type) =>
          useMechPage.setState((s) =>
            s.draft ? { draft: { ...s.draft, type, name: s.draft.nameTouched && s.draft.name ? s.draft.name : freeName(type) } } : s,
          )
        }
        kinetic={null}
        footer={
          <>
            <button type="button" className="btn small" onClick={() => useMechPage.setState({ draft: null })}>
              Cancel
            </button>
            <button type="button" className="btn primary small" disabled={!draft.type || !!problem} onClick={createFromDraft} data-mech-create>
              <Icon name="plus" size={14} /> Create {draft.type ? MECHANISM_TYPE_LABELS[draft.type].toLowerCase() : 'mechanism'}
            </button>
          </>
        }
      />
    );
  } else if (entry?.unreadable) {
    body = (
      <div className="mx-step-body">
        <h2 className="mx-body-title">{entry.name}</h2>
        <p className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>{entry.unreadable.error} Kinetic keeps this setup as it is and does not change it.</span>
        </p>
      </div>
    );
  } else if (entry) {
    const nameIssue = issues.find((i) => i.field === 'name' && i.level === 'error')?.message ?? null;
    const remove = entry.kinetic ? (
      <button type="button" className="btn ghost small mx-remove" onClick={() => void removeSetup(entry.name)} data-mech-remove>
        <Icon name="trash" size={14} /> Remove setup
      </button>
    ) : null;
    if (shown === 'type') {
      body = (
        <TypeStep
          name={entry.name}
          nameProblem={entry.kinetic ? nameIssue : nameProblem(entry.name)}
          nameMode="rename"
          onName={(to) => {
            const why = renameMechanism(entry.name, to);
            if (why) notify(why, 'warn');
          }}
          type={entry.kinetic?.type ?? null}
          onType={(t) => void changeType(t)}
          kinetic={kinetic}
          onEdit={(patch) => void editTypeStep(patch)}
          issues={issues.filter((i) => i.field !== 'name' && TYPE_FIELDS.has(i.field))}
          footer={entry.kinetic ? <StepFooter step="type" canNext extra={remove} /> : null}
        />
      );
    } else if (shown === 'devices' && kinetic) {
      body = (
        <DevicesStep
          name={entry.name}
          kinetic={kinetic}
          issues={issues}
          live={live}
          onEdit={edit}
          onEndGesture={endEditGesture}
          footer={<StepFooter step="devices" canNext={!hasErrors(issues.filter((i) => DEVICE_FIELDS.test(i.field)))} />}
        />
      );
    } else if (kinetic && (shown === 'calibrate' || shown === 'check' || shown === 'tune')) {
      const stepProps = {
        name: entry.name,
        kinetic,
        session: entry.session,
        issues,
        onBlocks: !!page.onBlocks[entry.name],
        dispatch: mechDispatch,
        onEndGesture: endEditGesture,
        footer: <StepFooter step={shown} canNext />,
      };
      body = shown === 'calibrate' ? <CalibrateStep {...stepProps} /> : shown === 'check' ? <CheckStep {...stepProps} /> : <TuneStep {...stepProps} />;
    } else if (shown === 'save' && kinetic) {
      body = (
        <SaveStep
          name={entry.name}
          kinetic={kinetic}
          session={entry.session}
          context={{ ...validateContextFor(mech, entry.name), live }}
          dispatch={mechDispatch}
          saveProject={() => saveProject({ quiet: true })}
          footer={<StepFooter step="save" canNext />}
        />
      );
    }
  }

  const showLayout = !!draft || !!entry;
  return (
    <div className="mx-page page-anim">
      <div className="page-header">
        <h1>Mechanisms</h1>
        <LastValues since={oldAt} />
        <span className="page-sub">Set up, check, and tune a lift, arm, turret, flywheel, roller, or servo, step by step.</span>
      </div>

      <ProjectBar />
      <MechanismCards entries={mech.entries} selected={mech.selected} drafting={!!draft} />

      {showLayout ? (
        <div className="mx-layout">
          <Rail steps={draft ? railSteps(null, []) : rail} current={draft ? 'type' : shown} />
          <section className="mx-body panel" aria-label={draft ? 'New mechanism' : `${entry?.name ?? ''}: ${STEP_LABELS[shown]}`}>
            {body}
          </section>
          <SafetyColumn name={draft ? null : (entry?.name ?? null)} kinetic={kinetic} />
        </div>
      ) : (
        <div className="mx-empty-state panel">
          <h2 className="mx-body-title">{mech.entries.length ? 'Pick a mechanism' : 'No mechanisms yet'}</h2>
          <p className="mx-body-hint">
            {mech.entries.length
              ? 'Choose a mechanism above to continue its setup, or start a new one.'
              : 'Start with the mechanism you want to tune first. Kinetic walks you through its devices, a hand calibration, a direction check, and tuning, then writes the code.'}
          </p>
          {!mech.entries.length && (
            <ol className="mx-steps-row" aria-label="The setup steps">
              {STEP_ORDER.map((id, i) => (
                <li key={id} className="mx-steps-item">
                  <span className="mx-steps-num" aria-hidden>
                    {i + 1}
                  </span>
                  {STEP_LABELS[id]}
                </li>
              ))}
            </ol>
          )}
          <div className="mx-actions">
            {/* With no mechanisms there is no New mechanism card above, so this button carries its marker. */}
            <button type="button" className="btn primary small" onClick={startDraft} data-mech-new={mech.entries.length ? undefined : ''}>
              <Icon name="plus" size={14} /> New mechanism
            </button>
            <button type="button" className="btn small" onClick={() => navigate('hardware')} title="Hardware: the robot's configured devices and the Device Tester">
              <Icon name="cpu" size={14} /> See the robot&rsquo;s devices
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
