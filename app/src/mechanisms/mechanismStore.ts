// Mechanisms wizard state as pure reducers: one entry per project mechanism with its `kinetic` setup (or none yet), this
// session's flags (directions confirmed, sweeps, setpoints run, gains applied on the robot but not saved), and the status
// the card list shows (Calibrated, Checked, Tuned, Saved, last edited; MECHANISM-TOOLS-SPEC §4.1).  The page wraps
// `reduceMechanisms` in its own hook and persists through the Auto Builder project (it writes only `kinetic`).
// Every action that edits carries its time (`at`, ISO) so the reducers stay pure.  Pure and test-importable.
import { encoderMotor, initialTicksPerUnit, isMotorType, isPositionType, newMechanism, parseKinetic, toV2 } from './types.ts';
import { differenceWindow, velocityFromPosition } from '../tuning/characterize/derivative.ts';
import { olsFit } from '../tuning/characterize/fit.ts';
import type {
  AnyKineticMechanism, GainKey, HoldProbeResult, KineticMechanism, MechCalibration, MechGains, MechMotor, MechOutput, MechanismType,
} from './types.ts';
import { applyHoldProbe } from './recipes.ts';
import { validateMechanism, type ValidateContext } from './validate.ts';
import type { CatalogMotor } from '../../shared/motorCatalog.ts';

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
        // devices carry over when both types use motors (with the motor model, gearing, and spool, which describe the
        // same hardware); everything measured for the old type does not
        const keep = isMotorType(a.mechType) && isMotorType(e.kinetic.type);
        const old = toV2(e.kinetic).physics;
        const physics = keep
          ? {
            ...fresh.physics,
            motor: old.motor,
            ...(old.motorOther ? { motorOther: old.motorOther } : {}),
            motorCount: Math.max(1, e.kinetic.motors.length),
            gearing: old.gearing,
            spoolDiameterIn: old.spoolDiameterIn ?? null,
          }
          : fresh.physics;
        const kinetic: KineticMechanism = {
          ...fresh,
          motors: keep ? e.kinetic.motors : [],
          limitSwitch: isPositionType(a.mechType) ? e.kinetic.limitSwitch : null,
          physics,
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
  /** The Devices step has no blocking problem (the motors, encoder, followers, switch, servo, and feed device). */
  devices: StepState;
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

/** Validation fields that belong to the Devices step (servoRange belongs to Calibrate). */
export const DEVICE_FIELD_PATTERN = /^(motors|limitSwitch|servo(?!Range)|feed|physics)/;

/** 'done' when the devices have no blocking problem (checked without the live robot or this session's results). */
function devicesState(name: string, m: AnyKineticMechanism): StepState {
  const noDevices = m.type === 'servo' ? !m.servo : m.motors.length === 0;
  if (noDevices) return 'todo';
  const blocked = validateMechanism(name, m).some((i) => i.level === 'error' && DEVICE_FIELD_PATTERN.test(i.field));
  return blocked ? 'todo' : 'done';
}

/** The card list's status for one mechanism. */
export function mechanismStatus(e: MechanismEntry): MechanismStatus {
  const unsavedGains = Object.keys(e.session.applied) as GainKey[];
  const m = e.kinetic;
  if (!m) {
    return {
      setUp: false, devices: 'todo', calibrated: 'todo', checked: 'todo', tuned: 'todo', saved: 'todo', unsavedGains, lastEdited: null,
    };
  }
  const devices = devicesState(e.name, m);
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

  return { setUp: true, devices, calibrated, checked, tuned, saved, unsavedGains, lastEdited: m.editedAt ?? null };
}

/** One line for the card: the steps done, in order, or what is next (Devices first while they have a problem). */
export function statusSummary(st: MechanismStatus): string {
  if (!st.setUp) return 'Not set up';
  const done = STATUS_STEPS.filter((s) => st[s.key] === 'done').map((s) => s.label);
  const next = st.devices === 'done' ? STATUS_STEPS.find((s) => st[s.key] === 'todo') : { step: 'Devices' };
  if (!done.length) return next ? `Next: ${next.step}` : 'Ready';
  return next ? `${done.join(', ')}; next: ${next.step}` : done.join(', ');
}

// ------------------------------------------------------------------------------------------------ robot tests (A3c)
// What the Calibrate, Check, and Tune steps send to the robot's mechanism tests (MECHANISM-TOOLS-SPEC §3.6, the library's
// MechanismTests) and how they read the answers.  Pure: the steps (pages/mechanisms/*Step.tsx) only render these.

/**
 * Test kinds the steps start (MechanismTests.KINDS).  MAX_SPEED, EXERCISE, BURST, and COAST are the Phase 2 flywheel and
 * roller tests (MECHANISM-TOOLS-SPEC T31, §4.7); the library runs all twelve (MechanismTests.RESERVED is empty).
 */
export type MechTestKind =
  | 'SWEEP' | 'JOG' | 'NUDGE' | 'HOLD_PROBE' | 'RAMP' | 'STEP' | 'SETPOINT_RUN' | 'CHECKS'
  | 'MAX_SPEED' | 'EXERCISE' | 'BURST' | 'COAST';

/** The robot's caps (TuneLimits.DEFAULT_POWER_CAP, MechanismTests.NUDGE_POWER_CAP and JOG_POWER_CAP). */
export const TEST_POWER_CAP = 0.4;
export const NUDGE_POWER_CAP = 0.35;
export const JOG_POWER_CAP = 0.2;
/** Volts a spinning type's faster default step speed needs: 80% of TEST_POWER_CAP at 12 V, leaving room for kP. */
export const STEP_PAIR_VOLTS = 0.8 * TEST_POWER_CAP * 12;
/** JOG's provisional window before Zero and Top are marked (MechanismTests.JOG_WINDOW_TICKS). */
export const JOG_WINDOW_TICKS = 300;
/** Tests refuse to start below this battery voltage (TuneLimits.BATTERY_BLOCK_VOLTS; §8.2). */
export const TEST_BATTERY_BLOCK_V = 12.0;

/**
 * testStart params for a mechanism test: the `kinetic` object as the project stores it plus the name, the gravity, and
 * the test limits merged into `limits` (soft limits only once there is a calibration to measure them from, and a power
 * cap never above the robot's default nor above the mechanism's own max power).  Ticks per unit go only when they can
 * be trusted: a position type's after its calibration, a spinning type's (typed ticks per wheel turn) whenever set.
 * `extra` holds the kind's own params.
 */
export function testParams(
  name: string,
  m: AnyKineticMechanism,
  extra: Record<string, unknown> = {},
  cap: number = TEST_POWER_CAP,
): Record<string, unknown> {
  const k = toV2(m);
  const limits: Record<string, unknown> = { powerCap: Math.min(cap, k.limits?.maxPower ?? 1, 1) };
  const position = isPositionType(k.type);
  const measurable = !!k.ticksPerUnit && k.ticksPerUnit > 0 && (!position || !!k.calibration);
  if (k.limits && measurable && position) {
    limits.min = k.limits.min;
    limits.max = k.limits.max;
  }
  const extraLimits = (extra.limits ?? {}) as Record<string, unknown>;
  const params: Record<string, unknown> = { ...k, name, gravity: k.gains.gravity, ...extra, limits: { ...limits, ...extraLimits } };
  if (!measurable) delete params.ticksPerUnit;
  if (k.units === 'ticks') params.ticksPerUnit = 1;
  return params;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * The top encoder speed the robot's solo stall rule reads as `limits.topTps` (MechanismTests.topTps): ticks/s at the
 * encoder motor, the catalog motor's free speed times its encoder counts per output-shaft turn / 60 (both at the motor's
 * own output, before any external gearing; the robot's physics.motorOther path computes the same), rounded to 0.1.  Null
 * unless `physics.motor` names a catalog motor with both numbers; a typed motor (physics.motorOther) gets none, since
 * the robot reads those values itself.
 */
export function catalogTopTps(physics: unknown, motors: readonly CatalogMotor[]): number | null {
  const id = obj(physics).motor;
  if (typeof id !== 'string' || !id) return null;
  const c = motors.find((x) => x.id === id);
  if (!c || !(c.freeRpm > 0) || !(c.encoderCountsPerRev > 0)) return null;
  const tps = Math.round(((c.freeRpm / 60) * c.encoderCountsPerRev) * 10) / 10;
  return Number.isFinite(tps) && tps > 0 ? tps : null;
}

/**
 * testParams output with `limits.topTps` added (catalogTopTps of its `physics`), so a solo run of a catalog motor whose
 * robot configuration names no motor type is not refused.  A copy; a `limits.topTps` already there stays.  Libraries
 * before the solo rules read `limits` by key and ignore it.
 */
export function withTopTps(params: Record<string, unknown>, motors: readonly CatalogMotor[]): Record<string, unknown> {
  const limits = obj(params.limits);
  if (limits.topTps !== undefined) return params;
  const topTps = catalogTopTps(params.physics, motors);
  return topTps == null ? params : { ...params, limits: { ...limits, topTps } };
}

/** The newest raw encoder reading of a test: the live progress value, else the last sample row's position. */
export function latestTicks(
  values: Readonly<Record<string, number>> | null | undefined,
  columns: readonly string[] | null,
  rows: readonly (readonly number[])[],
): number | null {
  const live = num(values?.positionTicks);
  if (live != null) return live;
  const i = columns ? columns.indexOf('position') : -1;
  for (let r = rows.length - 1; i >= 0 && r >= 0; r--) {
    const v = num(rows[r][i]);
    if (v != null) return v;
  }
  return null;
}

export interface CalibrationMarks {
  zero: number | null;
  top: number | null;
  horizontal: number | null;
}

/**
 * The calibration from the Zero, Top, and (arms) Horizontal marks and the travel the student typed (in `units`; ignored
 * for ticks), or why it cannot be made yet.  The encoder sign is +1 when the ticks grow toward Top.
 */
export function calibrationFromMarks(
  marks: CalibrationMarks,
  units: AnyKineticMechanism['units'],
  travel: number | null,
  measuredAt: string,
): { ok: true; calibration: MechCalibration; ticksPerUnit: number; travelTicks: number } | { ok: false; why: string } {
  if (marks.zero == null) return { ok: false, why: 'Mark zero first.' };
  if (marks.top == null) return { ok: false, why: 'Mark top (the far end) next.' };
  const travelTicks = Math.abs(marks.top - marks.zero);
  if (travelTicks < 20) {
    return { ok: false, why: 'Zero and Top are less than 20 ticks apart: move it all the way from one end stop to the other.' };
  }
  let ticksPerUnit = 1;
  if (units !== 'ticks') {
    if (travel == null || !(travel > 0)) return { ok: false, why: 'Type how far it moved between Zero and Top.' };
    ticksPerUnit = travelTicks / travel;
  }
  const calibration: MechCalibration = {
    zeroTicks: marks.zero,
    topTicks: marks.top,
    encoderSign: marks.top >= marks.zero ? 1 : -1,
    horizontalTicks: marks.horizontal,
    measuredAt,
  };
  return { ok: true, calibration, ticksPerUnit, travelTicks };
}

/** What a sweep adds to the session's sweep list: ticks per unit, or the travel in ticks when the units are ticks. */
export const sweepValue = (units: AnyKineticMechanism['units'], ticksPerUnit: number, travelTicks: number): number =>
  units === 'ticks' ? travelTicks : ticksPerUnit;

/** One NUDGE run (MechanismTests.Nudger.addResult). */
export interface NudgeRun {
  motors: string[];
  breakawayPower: number | null;
  moved: boolean;
  upTicks: number | null;
  direction: 'up' | 'reversed' | 'none';
}

export interface NudgeReading {
  runs: NudgeRun[];
  encoderAlive: boolean;
  /** The paired (or only) run's direction as the encoder saw it. */
  direction: 'up' | 'reversed' | 'none';
  diverged: boolean;
  divergencePct: number | null;
  driftTicks: number | null;
  thresholdTicks: number | null;
}

const dirWord = (v: unknown): NudgeRun['direction'] => (v === 'up' || v === 'reversed' ? v : 'none');

/** A NUDGE result's values (or the `nudge` part of a CHECKS result), or null when it has no runs. */
export function readNudge(values: unknown): NudgeReading | null {
  const v = obj(values);
  if (!Array.isArray(v.runs)) return null;
  const runs: NudgeRun[] = v.runs.map((r) => {
    const o = obj(r);
    return {
      motors: Array.isArray(o.motors) ? o.motors.filter((x): x is string => typeof x === 'string') : [],
      breakawayPower: num(o.breakawayPower),
      moved: o.moved === true,
      upTicks: num(o.upTicks),
      direction: dirWord(o.direction),
    };
  });
  return {
    runs,
    encoderAlive: v.encoderAlive === true,
    direction: dirWord(v.direction),
    diverged: v.diverged === true,
    divergencePct: num(v.divergencePct),
    driftTicks: num(v.driftTicks),
    thresholdTicks: num(v.thresholdTicks),
  };
}

/** The motors whose run alone moved the mechanism the other way from the paired run (candidates to reverse). */
export function reversedAlone(r: NudgeReading): string[] {
  const main = r.direction;
  if (main === 'none' || r.runs.length < 2) return [];
  return r.runs
    .filter((x) => x.motors.length === 1 && x.direction !== 'none' && x.direction !== main)
    .map((x) => x.motors[0]);
}

/** What the student saw during the nudge. */
export type DirectionAnswer = 'right' | 'wrong' | 'still';

/**
 * The student's answer against the encoder's reading (§4.1: a disagreement shows both and needs a re-nudge; directions are
 * never flipped silently).  confirmed: both agree it moved the right way.  reverse: both agree it moved the wrong way,
 * so every motor's direction flips (then nudge again).  disagree: the encoder and the eyes differ.  noMove: the encoder
 * did not move.
 */
export function directionVerdict(encoder: NudgeReading['direction'], answer: DirectionAnswer): 'confirmed' | 'reverse' | 'disagree' | 'noMove' {
  if (encoder === 'none') return answer === 'still' ? 'noMove' : 'disagree';
  if (answer === 'still') return 'disagree';
  if (encoder === 'up') return answer === 'right' ? 'confirmed' : 'disagree';
  return answer === 'wrong' ? 'reverse' : 'disagree';
}

/** The motors with the direction of the named ones (all when `names` is omitted) flipped. */
export function reverseMotors(motors: readonly MechMotor[], names?: readonly string[]): MechMotor[] {
  return motors.map((m) =>
    !names || names.includes(m.name) ? { ...m, direction: m.direction === 'FORWARD' ? 'REVERSE' : 'FORWARD' } : m);
}

/** One CHECKS result line (MechanismTests.Checks). */
export interface CheckLine {
  id: string;
  result: 'pass' | 'warn' | 'fail' | 'skip';
  message: string;
  modes?: Record<string, string | null>;
}

/** Names of the checks (MECHANISM-TOOLS-SPEC §4.5). */
export const CHECK_LABELS: Record<string, string> = {
  runMode: 'Run mode',
  encoderAlive: 'Encoder alive',
  direction: 'Direction',
  followerDirection: 'Follower direction',
  followerAgreement: 'Follower agreement',
  softLimits: 'Soft limits',
  stall: 'Stall',
  homing: 'Homing',
  servo: 'Servo',
  zeroPowerFloat: 'Zero-power FLOAT',
  countedVsFed: 'Counted versus fed',
};

/** A CHECKS result's lines in run order, with counts. */
export function readChecks(values: unknown): { lines: CheckLine[]; passed: number; warnings: number; failed: number } {
  const v = obj(values);
  const lines: CheckLine[] = (Array.isArray(v.checks) ? v.checks : []).map((c) => {
    const o = obj(c);
    const r = o.result;
    const line: CheckLine = {
      id: typeof o.id === 'string' ? o.id : '?',
      result: r === 'pass' || r === 'warn' || r === 'fail' ? r : 'skip',
      message: typeof o.message === 'string' ? o.message : '',
    };
    if (o.modes && typeof o.modes === 'object') {
      line.modes = Object.fromEntries(Object.entries(obj(o.modes)).map(([k, x]) => [k, typeof x === 'string' ? x : null]));
    }
    return line;
  });
  const count = (r: CheckLine['result']) => lines.filter((l) => l.result === r).length;
  return { lines, passed: count('pass'), warnings: count('warn'), failed: count('fail') };
}

/** A HOLD_PROBE result's values as the app's HoldProbeResult, or null when the probe measured nothing. */
export function readHoldProbe(values: unknown): HoldProbeResult | null {
  const v = obj(values);
  const kG = num(v.kG);
  const kS = num(v.kS);
  const up = num(v.upVolts);
  if (kG == null || kS == null || up == null) return null;
  const checks = (Array.isArray(v.checks) ? v.checks : [])
    .map((c) => ({ atFraction: num(obj(c).atFraction), kG: num(obj(c).kG) }))
    .filter((c): c is { atFraction: number; kG: number } => c.atFraction != null && c.kG != null);
  // four significant figures: the robot's arithmetic leaves float noise (0.9399999999999998) that would reach the code
  const sig4 = (x: number) => Number(x.toPrecision(4));
  return {
    kG: sig4(Math.max(0, kG)),
    kS: sig4(Math.max(0, kS)),
    upVolts: up,
    downVolts: num(v.downVolts),
    neverFalls: v.neverFalls === true,
    springOrTubing: v.springOrTubing === true,
    checks,
  };
}

/**
 * Rough kV from a STEP (volts held, peak speed): kV ≈ (V − kS − gravity) / peak speed in units/s.  A lift's gravity
 * helps going down and fights going up; an arm's varies with the angle, so it is left out (the estimate is rougher).
 * Null when the step did not move or the result is not positive.
 */
export function kvFromStep(values: unknown, m: AnyKineticMechanism): number | null {
  const v = obj(values);
  const volts = num(v.volts);
  const peak = num(v.peakTps);
  const dir = num(v.direction) ?? 1;
  const tpu = m.units === 'ticks' ? 1 : m.ticksPerUnit;
  if (volts == null || peak == null || !(peak > 0) || !tpu || !(tpu > 0)) return null;
  const gravity = m.gains.gravity === 'STATIC' ? dir * m.gains.kG : 0;
  const kv = (volts - m.gains.kS - gravity) / (peak / tpu);
  return kv > 0 && Number.isFinite(kv) ? kv : null;
}

/** kS from a NUDGE: the smallest breakaway power of the runs that moved, times the battery volts at the start. */
export function ksFromNudge(values: unknown): number | null {
  const r = readNudge(values);
  if (!r) return null;
  const volts = num(obj(values).batteryStartV) ?? 12;
  const powers = r.runs.filter((x) => x.moved && x.breakawayPower != null).map((x) => x.breakawayPower as number);
  if (!powers.length) return null;
  return Math.min(...powers) * volts;
}

/**
 * The quasistatic points of a RAMP for the kS and kV line: x = speed in units/s from timestamped position (at least
 * 50 ms windows, §4.4.2(b)), y = |applied volts|, only while ramping (phase 1 forward, 3 reverse) and moving faster than
 * `minSpeed` units/s.  Reverse points are mirrored so both directions fit one line.  With `kA` (V per unit/s², from
 * rampKa), each point's volts are less the share that accelerated the mechanism (kA times its acceleration), with speed,
 * volts, and acceleration over the same windows and away from phase changes, so the line's intercept is kS and not kS
 * plus kA times the ramp's steady acceleration.
 */
export function rampPoints(
  columns: readonly string[] | null,
  rows: readonly (readonly number[])[],
  ticksPerUnit: number,
  encoderSign: 1 | -1 = 1,
  minSpeed = 0,
  kA = 0,
): { x: number[]; y: number[] } {
  const out = { x: [] as number[], y: [] as number[] };
  if (kA > 0) {
    const r = rampSeries(columns, rows, ticksPerUnit, encoderSign);
    if (!r) return out;
    // the correction's acceleration over a wider window: a 50 ms difference of a 50 ms velocity carries the encoder's
    // count steps, and a ramp's acceleration changes slowly (rows that window would straddle a phase change are left out)
    const wide = RAMP_ACCEL_WINDOW_S;
    const aw = velocityFromPosition(r.t, r.v1, wide);
    r.use.forEach((ok, i) => {
      if (!ok || (r.phase[i] !== 1 && r.phase[i] !== 3) || !Number.isFinite(aw[i])) return;
      if (r.changes.some((c) => Math.abs(r.t[i] - c) < wide)) return;
      const s = Math.sign(r.Vw[i]);
      const x = r.v[i] * s;
      if (!(x > minSpeed)) return;
      out.x.push(x);
      out.y.push(Math.abs(r.Vw[i]) - kA * aw[i] * s);
    });
    return out;
  }
  if (!columns || !rows.length || !(ticksPerUnit > 0)) return out;
  const ci = (n: string) => columns.indexOf(n);
  const [it, ip, iv, ia] = [ci('tNanos'), ci('position'), ci('appliedVolts'), ci('aux1')];
  if (it < 0 || ip < 0 || iv < 0 || ia < 0) return out;
  const t = rows.map((r) => r[it] / 1e9);
  const vel = velocityFromPosition(t, rows.map((r) => r[ip]));
  rows.forEach((r, i) => {
    const phase = r[ia];
    if (phase !== 1 && phase !== 3) return;
    const volts = r[iv];
    const speed = (vel[i] * encoderSign) / ticksPerUnit;
    if (!Number.isFinite(volts) || !Number.isFinite(speed) || volts === 0) return;
    const s = Math.sign(volts);
    const x = speed * s;
    if (!(x > minSpeed)) return;
    out.x.push(x);
    out.y.push(Math.abs(volts));
  });
  return out;
}

/** Window (s) of the acceleration rampPoints removes kA times. */
const RAMP_ACCEL_WINDOW_S = 0.25;

/** The trapezoid average of x over each sample's difference window (NaN where none fits); `held` for step-held volts. */
function windowAverage(t: readonly number[], x: readonly number[], held = false): number[] {
  return t.map((_, i) => {
    const w = differenceWindow(t, i);
    if (!w) return NaN;
    let s = 0;
    for (let m = w[0]; m < w[1]; m++) s += (held ? x[m] : (x[m] + x[m + 1]) / 2) * (t[m + 1] - t[m]);
    return s / (t[w[1]] - t[w[0]]);
  });
}

/**
 * A RAMP run as the §4.4.3 regression reads it: velocity from position over 50 ms windows (v1), acceleration by the same
 * difference of it (a), velocity and volts averaged over the windows again (v, Vw) so all three describe the same stretch
 * of time, and the rows a fit may use (finite, moving faster than the hub's velocity step, away from a phase change or a
 * volts reversal, which the windows would straddle).
 */
function rampSeries(columns: readonly string[] | null, rows: readonly (readonly number[])[], ticksPerUnit: number, encoderSign: 1 | -1) {
  if (!columns || rows.length < 10 || !(ticksPerUnit > 0)) return null;
  const ci = (n: string) => columns.indexOf(n);
  const [it, ip, iv, ia] = [ci('tNanos'), ci('position'), ci('appliedVolts'), ci('aux1')];
  if (it < 0 || ip < 0 || iv < 0 || ia < 0) return null;
  const t = rows.map((r) => r[it] / 1e9);
  const V = rows.map((r) => r[iv]);
  const phase = rows.map((r) => r[ia]);
  const v1 = velocityFromPosition(t, rows.map((r) => (r[ip] * encoderSign) / ticksPerUnit));
  const a = velocityFromPosition(t, v1);
  const v = windowAverage(t, v1);
  const Vw = windowAverage(t, windowAverage(t, V, true));
  const spans = t.map((_, i) => { const w = differenceWindow(t, i); return w ? t[w[1]] - t[w[0]] : NaN; }).filter(Number.isFinite).sort((p, q) => p - q);
  const guardS = Math.max(0.1, spans[Math.floor(spans.length / 2)] ?? 0);
  const changes: number[] = [];
  for (let i = 1; i < t.length; i++) if (phase[i] !== phase[i - 1] || V[i] * V[i - 1] < 0) changes.push(t[i]);
  const floor = 20 / ticksPerUnit; // the hub's velocity step: slower is not trusted as motion
  const use = t.map((ti, i) =>
    i > 0 && i < t.length - 1 && [v[i], a[i], Vw[i]].every(Number.isFinite) && Math.abs(v[i]) > floor && !changes.some((c) => Math.abs(ti - c) < guardS));
  return { t, phase, changes, v1, v, a, Vw, use };
}

/**
 * kA (V per unit/s²) of a spinning mechanism from one RAMP run, by the §4.4.3 regression: acceleration against speed,
 * volts, and direction over every usable sample (the coast between the ramps is what tells kA from kS).  A slow ramp still
 * accelerates the wheel, by about rate / kV, so a plain line through volts against speed reads kS + kA·rate/kV;
 * rampPoints takes this kA to remove that.  Null when the fit cannot tell the terms apart or kA is over 25% uncertain,
 * which leaves the plain line.  No R² floor: on a slow ramp of a heavy wheel the encoder's count steps dominate the
 * small acceleration, so R² drops while kA stays precise.  A run with one direction only (stopped after the forward
 * ramp) fits without the direction column, which the intercept then stands in for.
 */
export function rampKa(
  columns: readonly string[] | null,
  rows: readonly (readonly number[])[],
  ticksPerUnit: number,
  encoderSign: 1 | -1 = 1,
): number | null {
  const r = rampSeries(columns, rows, ticksPerUnit, encoderSign);
  if (!r) return null;
  const cols = { v: [] as number[], V: [] as number[], sgn: [] as number[], a: [] as number[] };
  r.use.forEach((ok, i) => {
    if (!ok) return;
    cols.v.push(r.v[i]);
    cols.V.push(r.Vw[i]);
    cols.sgn.push(Math.sign(r.v[i]));
    cols.a.push(r.a[i]);
  });
  // a constant direction column is collinear with the intercept; coef[1] and stdErr[1] stay the volts term either way
  const oneWay = cols.sgn.every((s) => s === cols.sgn[0]);
  const fit = olsFit(oneWay ? [cols.v, cols.V] : [cols.v, cols.V, cols.sgn], cols.a, { intercept: true });
  if (!fit.ok || !(fit.stdErr[1] <= 0.25 * Math.abs(fit.coef[1]))) return null;
  const kA = 1 / fit.coef[1];
  return Number.isFinite(kA) && kA > 0 ? kA : null;
}

/** One SETPOINT_RUN step (MechanismTests.SetpointRun). */
export interface SetpointStep {
  setpoint: number;
  timeToTarget: number | null;
  overshoot: number | null;
  finalError: number | null;
  reached: boolean;
}

/** A SETPOINT_RUN result's per-setpoint stats. */
export function readSetpointSteps(values: unknown): SetpointStep[] {
  const v = obj(values);
  return (Array.isArray(v.steps) ? v.steps : []).map((s) => {
    const o = obj(s);
    return {
      setpoint: num(o.setpoint) ?? NaN,
      timeToTarget: num(o.timeToTargetS),
      overshoot: num(o.overshoot),
      finalError: num(o.finalError),
      reached: o.reached === true,
    };
  });
}

/**
 * Two setpoints to step between: 25% and 75% of the soft limits (position types), or, for spinning types, half and all
 * of the speed the feedforward holds at STEP_PAIR_VOLTS (inside the tests' power cap, so the faster one is reachable),
 * or a fixed pair when kV is not fitted yet or kS leaves under a quarter of STEP_PAIR_VOLTS.
 */
export function defaultStepPair(m: AnyKineticMechanism): [number, number] | null {
  if (isPositionType(m.type)) {
    const l = m.limits;
    if (!l || !(l.max > l.min)) return null;
    const at = (f: number) => Number((l.min + f * (l.max - l.min)).toPrecision(3));
    return [at(0.25), at(0.75)];
  }
  if (m.type === 'flywheel' || m.type === 'roller') {
    const g = m.gains;
    const fallback = m.units === 'ticks' ? 1500 : 20;
    // the fitted speed only with about 1 V left above kS: a stiff roller's NUDGE kS can reach STEP_PAIR_VOLTS
    const head = STEP_PAIR_VOLTS - g.kS;
    const top = g.kV > 0 && head > 0.25 * STEP_PAIR_VOLTS ? head / g.kV : fallback;
    const r = (x: number) => Number(x.toPrecision(3));
    return [r(top * 0.5), r(top)];
  }
  return null;
}
