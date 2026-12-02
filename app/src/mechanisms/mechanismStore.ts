// Mechanisms wizard state as pure reducers: one entry per project mechanism with its `kinetic` setup (or none yet), this
// session's flags (directions confirmed, sweeps, setpoints run, gains applied on the robot but not saved), and the status
// the card list shows (Calibrated, Checked, Tuned, Saved, last edited; MECHANISM-TOOLS-SPEC §4.1).  The page wraps
// `reduceMechanisms` in its own hook and persists through the Auto Builder project (it writes only `kinetic`).
// Every action that edits carries its time (`at`, ISO) so the reducers stay pure.  Pure and test-importable.
import { encoderMotor, initialTicksPerUnit, isMotorType, isPositionType, newMechanism, parseKinetic, toV2 } from './types.ts';
import type {
  AnyKineticMechanism, GainKey, HoldProbeResult, KineticMechanism, MechCalibration, MechGains, MechOutput, MechanismType,
} from './types.ts';
import { applyHoldProbe } from './recipes.ts';
import type { ValidateContext } from './validate.ts';

export interface SessionFlags {
  directionsConfirmed: boolean;
  sweeps: number[]; // ticks per unit from each sweep this session
  setpointsRun: string[];
  applied: Partial<Record<GainKey, number>>; // applied on the robot, not yet saved ("not saved" badge)
}

export interface MechanismEntry {
  name: string; // the Auto Builder's mechanism name
  kinetic: AnyKineticMechanism | null; // null: not set up in the wizard yet
  /** A `kinetic` object this app could not read: kept, never edited or written back. */
  unreadable?: { raw: unknown; error: string };
  warnings: string[]; // from loading
  dirty: boolean; // `kinetic` changed since the project was loaded or last written
  session: SessionFlags;
}

export interface MechanismsState {
  entries: MechanismEntry[];
  selected: string | null;
}

export type MechanismAction =
  | { type: 'load'; mechanisms: readonly { name: string; kinetic?: unknown }[] }
  | { type: 'select'; name: string | null }
  | { type: 'setUp'; name: string; mechType: MechanismType; at: string }
  | { type: 'clearSetup'; name: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'edit'; name: string; patch: Partial<Omit<KineticMechanism, 'version' | 'type'>>; at: string }
  | { type: 'setType'; name: string; mechType: MechanismType; at: string }
  | { type: 'setCalibration'; name: string; calibration: MechCalibration; ticksPerUnit: number | null; at: string }
  | { type: 'addSweep'; name: string; ticksPerUnit: number }
  | { type: 'confirmDirections'; name: string }
  | { type: 'markChecked'; name: string; at: string }
  | { type: 'setGains'; name: string; gains: Partial<MechGains>; at: string }
  | { type: 'applyHoldProbe'; name: string; result: HoldProbeResult; at: string }
  | { type: 'appliedOnRobot'; name: string; gain: GainKey; value: number }
  | { type: 'setpointRun'; name: string; setpoint: string }
  | { type: 'markSaved'; name: string; output: MechOutput; at: string }
  | { type: 'markWritten'; names?: readonly string[] };

export const emptySession = (): SessionFlags => ({ directionsConfirmed: false, sweeps: [], setpointsRun: [], applied: {} });
export const emptyMechanisms = (): MechanismsState => ({ entries: [], selected: null });

function loadEntry(name: string, raw: unknown, prev: MechanismEntry | undefined): MechanismEntry {
  const session = prev?.session ?? emptySession();
  if (raw === undefined || raw === null) return { name, kinetic: null, warnings: [], dirty: false, session };
  const r = parseKinetic(raw);
  if (!r.ok) return { name, kinetic: null, unreadable: { raw, error: r.error }, warnings: [], dirty: false, session };
  return { name, kinetic: r.value, warnings: r.warnings, dirty: false, session };
}

const sameMotors = (a: KineticMechanism['motors'], b: KineticMechanism['motors']): boolean =>
  a.length === b.length &&
  a.every((m, i) => m.name === b[i].name && m.direction === b[i].direction && !!m.encoder === !!b[i].encoder && !!m.follower === !!b[i].follower);

/** True when a patch changes the devices the Check step confirmed (motors, their directions and roles, or the switch). */
function devicesChanged(m: AnyKineticMechanism, patch: Partial<KineticMechanism>): boolean {
  return (!!patch.motors && !sameMotors(m.motors, patch.motors)) ||
    (patch.limitSwitch !== undefined && patch.limitSwitch !== m.limitSwitch);
}

/** Applies an edit and the invalidation it implies (new devices need a new Check; new units void per-unit values). */
function edited(m: AnyKineticMechanism, patch: Partial<KineticMechanism>, at: string): KineticMechanism {
  const base = toV2(m);
  const next: KineticMechanism = { ...base, ...patch, version: 2, type: base.type, editedAt: at };
  if (devicesChanged(base, patch)) next.checkedAt = null;
  if (patch.motors && encoderMotor(base)?.name !== encoderMotor(next)?.name && !('calibration' in patch)) {
    next.calibration = null;
  }
  if (patch.units && patch.units !== base.units) {
    if (!('ticksPerUnit' in patch)) next.ticksPerUnit = initialTicksPerUnit(patch.units);
    if (!('limits' in patch)) next.limits = null;
    if (!('profile' in patch)) next.profile = null;
    if (!('setpoints' in patch)) next.setpoints = [];
    if (!('gains' in patch)) next.gains = { ...base.gains, kP: 0, kI: 0, kD: 0, kV: 0, kA: 0 };
  }
  return next;
}

function updateEntry(state: MechanismsState, name: string, f: (e: MechanismEntry) => MechanismEntry): MechanismsState {
  const i = state.entries.findIndex((e) => e.name === name);
  if (i < 0) return state;
  const cur = state.entries[i];
  const next = f(cur);
  if (next === cur) return state;
  const entries = state.entries.slice();
  entries[i] = next;
  return { ...state, entries };
}

/** Edits the set-up mechanism of an entry; entries without a readable setup are left alone. */
function editKinetic(
  state: MechanismsState, name: string, f: (m: AnyKineticMechanism, e: MechanismEntry) => AnyKineticMechanism,
): MechanismsState {
  return updateEntry(state, name, (e) => (e.kinetic ? { ...e, kinetic: f(e.kinetic, e), dirty: true } : e));
}

const session = (state: MechanismsState, name: string, f: (s: SessionFlags) => SessionFlags): MechanismsState =>
  updateEntry(state, name, (e) => ({ ...e, session: f(e.session) }));

export function reduceMechanisms(state: MechanismsState, a: MechanismAction): MechanismsState {
  switch (a.type) {
    case 'load': {
      const prev = new Map(state.entries.map((e) => [e.name, e]));
      const entries = a.mechanisms.map((m) => loadEntry(m.name, m.kinetic, prev.get(m.name)));
      const selected = state.selected && entries.some((e) => e.name === state.selected) ? state.selected : null;
      return { entries, selected };
    }
    case 'select':
      return a.name === null || state.entries.some((e) => e.name === a.name) ? { ...state, selected: a.name } : state;
    case 'setUp': {
      const existing = state.entries.find((e) => e.name === a.name);
      if (existing && (existing.kinetic || existing.unreadable)) return state;
      const kinetic: KineticMechanism = { ...newMechanism(a.mechType), editedAt: a.at };
      const entry: MechanismEntry = { name: a.name, kinetic, warnings: [], dirty: true, session: emptySession() };
      const entries = existing ? state.entries.map((e) => (e === existing ? entry : e)) : [...state.entries, entry];
      return { entries, selected: a.name };
    }
    case 'clearSetup':
      return updateEntry(state, a.name, (e) =>
        e.kinetic ? { ...e, kinetic: null, warnings: [], dirty: true, session: emptySession() } : e);
    case 'rename': {
      if (a.from === a.to || state.entries.some((e) => e.name === a.to)) return state;
      const next = updateEntry(state, a.from, (e) => ({ ...e, name: a.to }));
      return next.selected === a.from ? { ...next, selected: a.to } : next;
    }
    case 'edit': {
      // new devices also void this session's direction confirmation, so Check and Save ask for a new Check
      const e = findEntry(state, a.name);
      const recheck = !!e?.kinetic && e.session.directionsConfirmed && devicesChanged(e.kinetic, a.patch);
      const next = editKinetic(state, a.name, (m) => edited(m, a.patch, a.at));
      return recheck ? session(next, a.name, (s) => ({ ...s, directionsConfirmed: false })) : next;
    }
    case 'setType':
      return updateEntry(state, a.name, (e) => {
        if (!e.kinetic || e.kinetic.type === a.mechType) return e;
        const fresh = newMechanism(a.mechType);
        // devices carry over when both types use motors; everything measured for the old type does not
        const keep = isMotorType(a.mechType) && isMotorType(e.kinetic.type);
        const kinetic: KineticMechanism = {
          ...fresh,
          motors: keep ? e.kinetic.motors : [],
          limitSwitch: isPositionType(a.mechType) ? e.kinetic.limitSwitch : null,
          editedAt: a.at,
        };
        return { ...e, kinetic, dirty: true, session: emptySession() };
      });
    case 'setCalibration':
      return editKinetic(state, a.name, (m) => edited(m, { calibration: a.calibration, ticksPerUnit: a.ticksPerUnit }, a.at));
    case 'addSweep':
      return Number.isFinite(a.ticksPerUnit) && a.ticksPerUnit > 0
        ? session(state, a.name, (s) => ({ ...s, sweeps: [...s.sweeps, a.ticksPerUnit] }))
        : state;
    case 'confirmDirections':
      return session(state, a.name, (s) => (s.directionsConfirmed ? s : { ...s, directionsConfirmed: true }));
    case 'markChecked': {
      const next = editKinetic(state, a.name, (m) => ({ ...toV2(m), checkedAt: a.at, editedAt: a.at }));
      return session(next, a.name, (s) => ({ ...s, directionsConfirmed: true }));
    }
    case 'setGains':
      return editKinetic(state, a.name, (m) => {
        const source = a.gains.source ?? 'tuned';
        return edited(m, { gains: { ...m.gains, ...a.gains, source } }, a.at);
      });
    case 'applyHoldProbe':
      return editKinetic(state, a.name, (m) => edited(m, { gains: applyHoldProbe(m.gains, a.result) }, a.at));
    case 'appliedOnRobot':
      return Number.isFinite(a.value)
        ? session(state, a.name, (s) => ({ ...s, applied: { ...s.applied, [a.gain]: a.value } }))
        : state;
    case 'setpointRun':
      return session(state, a.name, (s) =>
        s.setpointsRun.includes(a.setpoint) ? s : { ...s, setpointsRun: [...s.setpointsRun, a.setpoint] });
    case 'markSaved': {
      const next = editKinetic(state, a.name, (m) => ({ ...toV2(m), output: a.output, savedAt: a.at }));
      return session(next, a.name, (s) => ({ ...s, applied: {} }));
    }
    case 'markWritten': {
      let changed = false;
      const entries = state.entries.map((e) => {
        if (!e.dirty || (a.names && !a.names.includes(e.name))) return e;
        changed = true;
        return { ...e, dirty: false };
      });
      return changed ? { ...state, entries } : state;
    }
  }
}

// ------------------------------------------------------------------------------------------------ selectors

export const findEntry = (s: MechanismsState, name: string | null): MechanismEntry | null =>
  (name == null ? null : s.entries.find((e) => e.name === name)) ?? null;

/** Each changed mechanism's `kinetic` for the project (null removes it).  Unreadable setups are never returned. */
export function projectChanges(s: MechanismsState): { name: string; kinetic: AnyKineticMechanism | null }[] {
  return s.entries.filter((e) => e.dirty && !e.unreadable).map((e) => ({ name: e.name, kinetic: e.kinetic }));
}

/** What validateMechanism needs from the rest of the state (the caller adds `live` when connected). */
export function validateContextFor(s: MechanismsState, name: string): ValidateContext {
  const e = findEntry(s, name);
  return {
    others: s.entries.filter((x) => x.name !== name).map((x) => ({ name: x.name, kinetic: x.kinetic })),
    sweeps: e?.session.sweeps ?? [],
    session: e ? { directionsConfirmed: e.session.directionsConfirmed, setpointsRun: e.session.setpointsRun } : null,
  };
}

// ------------------------------------------------------------------------------------------------ status

export type StepState = 'done' | 'todo' | 'skipped';

export interface MechanismStatus {
  setUp: boolean;
  calibrated: StepState;
  checked: StepState;
  tuned: StepState;
  saved: StepState;
  unsavedGains: GainKey[]; // applied on the robot this session and not saved
  lastEdited: string | null;
}

export const STATUS_STEPS = [
  { key: 'calibrated', label: 'Calibrated', step: 'Calibrate' },
  { key: 'checked', label: 'Checked', step: 'Check' },
  { key: 'tuned', label: 'Tuned', step: 'Tune' },
  { key: 'saved', label: 'Saved', step: 'Save' },
] as const;

const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

/** The card list's status for one mechanism. */
export function mechanismStatus(e: MechanismEntry): MechanismStatus {
  const unsavedGains = Object.keys(e.session.applied) as GainKey[];
  const m = e.kinetic;
  if (!m) {
    return { setUp: false, calibrated: 'todo', checked: 'todo', tuned: 'todo', saved: 'todo', unsavedGains, lastEdited: null };
  }
  let calibrated: StepState;
  if (isPositionType(m.type)) calibrated = m.calibration && m.ticksPerUnit && m.ticksPerUnit > 0 ? 'done' : 'todo';
  else if (m.type === 'servo') calibrated = m.servoRange ? 'done' : 'todo';
  else calibrated = 'skipped';

  const checked: StepState = m.checkedAt || e.session.directionsConfirmed ? 'done' : 'todo';

  let tuned: StepState;
  if (m.type === 'roller') tuned = 'skipped';
  else if (m.type === 'servo') tuned = m.setpoints.length > 0 ? 'done' : 'todo';
  else tuned = m.gains.source !== 'default' ? 'done' : 'todo';

  const savedAt = time(m.savedAt);
  const editedAt = time(m.editedAt);
  const saved: StepState =
    Number.isFinite(savedAt) && !(editedAt > savedAt) && unsavedGains.length === 0 ? 'done' : 'todo';

  return { setUp: true, calibrated, checked, tuned, saved, unsavedGains, lastEdited: m.editedAt ?? null };
}

/** One line for the card: the steps done, in order, or what is next. */
export function statusSummary(st: MechanismStatus): string {
  if (!st.setUp) return 'Not set up';
  const done = STATUS_STEPS.filter((s) => st[s.key] === 'done').map((s) => s.label);
  const next = STATUS_STEPS.find((s) => st[s.key] === 'todo');
  if (!done.length) return next ? `Next: ${next.step}` : 'Ready';
  return next ? `${done.join(', ')}; next: ${next.step}` : done.join(', ');
}
