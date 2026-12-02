// Controller tests (CONTROLLERS-SPEC section 5.4): the "press every button" checklist, the stick drift check, and the
// range check, as pure state machines.  Each step takes the state and one PadInput sample (plus the time where it
// matters) and returns the next state and any announcements.  ui/TestPanel.tsx drives them; node --test checks them.
import type { ControlId } from '@shared/protocol';
import type { PadInput } from './types';
import type { FamilyDef } from './families.ts';
import { TRIGGER_PRESSED } from './controlIds.ts';
import { joinList } from './text.ts';

// ------------------------------------------------------------------------------------------------ pressed controls

/** Is this control pressed now?  Triggers at TRIGGER_PRESSED (0.5) or more, the SDK threshold. */
export function isPressed(input: PadInput, id: string): boolean {
  if (id === 'left_trigger') return input.triggers.lt >= TRIGGER_PRESSED;
  if (id === 'right_trigger') return input.triggers.rt >= TRIGGER_PRESSED;
  return !!input.buttons[id as ControlId];
}

/** The controls of this family pressed now, in the family's drawing order. */
export function pressedControls(input: PadInput, family: FamilyDef): ControlId[] {
  return family.controls.map((c) => c.id).filter((id) => isPressed(input, id));
}

/** Did any value change?  (Drives "Last input …", measured in the app for both sources.) */
export function sameInput(a: PadInput | null | undefined, b: PadInput | null | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.axes.lx !== b.axes.lx || a.axes.ly !== b.axes.ly || a.axes.rx !== b.axes.rx || a.axes.ry !== b.axes.ry) return false;
  if (a.triggers.lt !== b.triggers.lt || a.triggers.rt !== b.triggers.rt) return false;
  const keys = new Set([...Object.keys(a.buttons), ...Object.keys(b.buttons)]);
  for (const k of keys) if (!!a.buttons[k as ControlId] !== !!b.buttons[k as ControlId]) return false;
  const ta = a.touch ?? {};
  const tb = b.touch ?? {};
  const same = (p?: [number, number], q?: [number, number]) => (!p && !q) || (!!p && !!q && p[0] === q[0] && p[1] === q[1]);
  return same(ta.f1, tb.f1) && same(ta.f2, tb.f2);
}

// ------------------------------------------------------------------------------------------------ checklist

export type StickId = 'left_stick' | 'right_stick';
export type Direction = 'up' | 'down' | 'left' | 'right';
export const DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right'];

/** A stick counts as moved in a direction at this magnitude or more. */
export const STICK_MOVED = 0.9;

export interface ChecklistItem {
  /** A ControlId (a stick item means "moved in all 4 directions"). */
  id: ControlId;
  kind: 'button' | 'trigger' | 'stick';
}

/** Every control of the shown family: digital buttons, triggers, stick clicks, the touchpad if present, and both sticks. */
export function checklistItems(family: FamilyDef): ChecklistItem[] {
  return family.controls.map((c) => ({
    id: c.id,
    kind: c.kind === 'trigger' ? ('trigger' as const) : c.kind === 'stick' ? ('stick' as const) : ('button' as const),
  }));
}

export interface ChecklistState {
  items: ChecklistItem[];
  seen: Partial<Record<ControlId, true>>;
  /** "Mark not applicable": left out of the total. */
  na: Partial<Record<ControlId, true>>;
  dirs: Record<StickId, Partial<Record<Direction, true>>>;
  started: boolean;
  /** Quarters announced so far (0..3); 4 = "All controls work" announced. */
  milestone: number;
}

export function newChecklist(family: FamilyDef): ChecklistState {
  return { items: checklistItems(family), seen: {}, na: {}, dirs: { left_stick: {}, right_stick: {} }, started: false, milestone: 0 };
}

export function stickDirection(x: number, y: number, min = STICK_MOVED): Direction | null {
  if (Math.hypot(x, y) < min) return null;
  // SDK y is negative when pushed up
  if (Math.abs(y) >= Math.abs(x)) return y < 0 ? 'up' : 'down';
  return x < 0 ? 'left' : 'right';
}

export interface ChecklistProgress {
  seen: number;
  total: number;
  done: boolean;
  /** "14 of 21 controls seen" */
  text: string;
}

export function checklistProgress(s: ChecklistState): ChecklistProgress {
  const counted = s.items.filter((i) => !s.na[i.id]);
  const seen = counted.filter((i) => s.seen[i.id]).length;
  const total = counted.length;
  const done = total > 0 && seen === total;
  return { seen, total, done, text: done ? 'All controls work' : `${seen} of ${total} controls seen` };
}

function withMilestones(next: ChecklistState, events: string[]): { state: ChecklistState; events: string[] } {
  const p = checklistProgress(next);
  if (p.done) {
    if (next.milestone < 4) {
      events.push('All controls work');
      next = { ...next, milestone: 4 };
    }
    return { state: next, events };
  }
  const quarter = p.total ? Math.floor((p.seen * 4) / p.total) : 0;
  if (quarter > next.milestone && quarter < 4) {
    events.push(`${p.seen} of ${p.total} controls seen`);
    next = { ...next, milestone: quarter };
  }
  return { state: next, events };
}

/** One sample.  events = the announcements for the polite live region ("Checklist started", quarters, "All controls work"). */
export function checklistStep(s: ChecklistState, input: PadInput): { state: ChecklistState; events: string[] } {
  const events: string[] = [];
  let seen = s.seen;
  let dirs = s.dirs;
  let changed = false;
  for (const item of s.items) {
    if (item.kind === 'stick') {
      const which = item.id as StickId;
      const [x, y] = which === 'left_stick' ? [input.axes.lx, input.axes.ly] : [input.axes.rx, input.axes.ry];
      const d = stickDirection(x, y);
      if (d && !dirs[which][d]) {
        dirs = { ...dirs, [which]: { ...dirs[which], [d]: true } };
        changed = true;
      }
      if (!seen[item.id] && DIRECTIONS.every((k) => dirs[which][k])) {
        seen = { ...seen, [item.id]: true };
        changed = true;
      }
    } else if (!seen[item.id] && isPressed(input, item.id)) {
      seen = { ...seen, [item.id]: true };
      changed = true;
    }
  }
  if (!changed) return { state: s, events };
  let next: ChecklistState = { ...s, seen, dirs };
  if (!s.started) {
    events.push('Checklist started');
    next = { ...next, started: true };
  }
  return withMilestones(next, events);
}

export function markNotApplicable(s: ChecklistState, id: ControlId, on: boolean): { state: ChecklistState; events: string[] } {
  const na = { ...s.na };
  if (on) na[id] = true;
  else delete na[id];
  return withMilestones({ ...s, na }, []);
}

/** Directions a stick reached so far ("up, down, and left"). */
export function stickProgressText(s: ChecklistState, which: StickId): string {
  const got = DIRECTIONS.filter((d) => s.dirs[which][d]);
  return got.length ? `Reached ${joinList(got)}` : 'Move it all the way up, down, left, and right';
}

// ------------------------------------------------------------------------------------------------ drift

/** Default deadzones: the laptop matches the virtual pad's readPad (0.06); the robot uses 0.05. */
export const DEADZONE_LAPTOP = 0.06;
export const DEADZONE_ROBOT = 0.05;
/** "Let go of both sticks": a 1 s countdown, then 1.5 s of samples. */
export const DRIFT_COUNTDOWN_MS = 1000;
export const DRIFT_SAMPLE_MS = 1500;

export interface StickStats {
  meanAbsX: number;
  meanAbsY: number;
  maxAbsX: number;
  maxAbsY: number;
  maxMag: number;
}

export function stickStats(samples: readonly [number, number][]): StickStats {
  if (!samples.length) return { meanAbsX: 0, meanAbsY: 0, maxAbsX: 0, maxAbsY: 0, maxMag: 0 };
  let sx = 0;
  let sy = 0;
  let mx = 0;
  let my = 0;
  let mm = 0;
  for (const [x, y] of samples) {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    sx += ax;
    sy += ay;
    mx = Math.max(mx, ax);
    my = Math.max(my, ay);
    mm = Math.max(mm, Math.hypot(x, y));
  }
  return { meanAbsX: sx / samples.length, meanAbsY: sy / samples.length, maxAbsX: mx, maxAbsY: my, maxMag: mm };
}

/** The smallest deadzone that hides this drift: ceil((max + 0.02) * 100) / 100. */
export function suggestedDeadzone(maxMag: number): number {
  return Math.ceil(Math.round((maxMag + 0.02) * 1e6) / 1e4 - 1e-9) / 100;
}

export interface DriftVerdict {
  ok: boolean;
  /** "Centered", or "Drift: 0.09 at rest, more than the 0.06 deadzone. Use a deadzone of at least 0.11 or replace the controller." */
  text: string;
  suggested: number | null;
}

const two = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

export function driftVerdict(stats: StickStats, deadzone: number): DriftVerdict {
  if (stats.maxMag < deadzone) return { ok: true, text: 'Centered', suggested: null };
  const suggested = suggestedDeadzone(stats.maxMag);
  return {
    ok: false,
    text:
      `Drift: ${two(stats.maxMag)} at rest, more than the ${two(deadzone)} deadzone. ` +
      `Use a deadzone of at least ${two(suggested)} or replace the controller.`,
    suggested,
  };
}

export type DriftPhase = 'idle' | 'letGo' | 'sampling' | 'done';

export interface DriftState {
  phase: DriftPhase;
  startedAt: number;
  left: [number, number][];
  right: [number, number][];
  result?: { left: StickStats; right: StickStats };
}

export const DRIFT_IDLE: DriftState = { phase: 'idle', startedAt: 0, left: [], right: [] };

export function startDrift(now: number): DriftState {
  return { phase: 'letGo', startedAt: now, left: [], right: [] };
}

/** One sample at time now (ms).  Moves letGo → sampling → done by the clock; collects samples while sampling. */
export function driftStep(s: DriftState, now: number, input: PadInput): DriftState {
  if (s.phase === 'idle' || s.phase === 'done') return s;
  const t = now - s.startedAt;
  if (t < DRIFT_COUNTDOWN_MS) return s;
  if (t < DRIFT_COUNTDOWN_MS + DRIFT_SAMPLE_MS) {
    return {
      ...s,
      phase: 'sampling',
      left: [...s.left, [input.axes.lx, input.axes.ly]],
      right: [...s.right, [input.axes.rx, input.axes.ry]],
    };
  }
  // The robot publishes a snapshot only when a value changes, so a stick that rests (drifting or not) may send no
  // sample during the window: judge the value it rests at instead of reporting "Centered" from no data.
  const left = s.left.length ? s.left : [[input.axes.lx, input.axes.ly] as [number, number]];
  const right = s.right.length ? s.right : [[input.axes.rx, input.axes.ry] as [number, number]];
  return { ...s, phase: 'done', left, right, result: { left: stickStats(left), right: stickStats(right) } };
}

/** Countdown seconds left while letGo ("Let go of both sticks… 1"). */
export function driftCountdown(s: DriftState, now: number): number {
  return s.phase === 'letGo' ? Math.max(0, Math.ceil((DRIFT_COUNTDOWN_MS - (now - s.startedAt)) / 1000)) : 0;
}

// ------------------------------------------------------------------------------------------------ range

/** A stick passes when each of 8 sectors reaches this magnitude. */
export const RANGE_STICK = 0.95;
/** A trigger passes when squeezed to this value or more and then released to RANGE_TRIGGER_RELEASE or less. */
export const RANGE_TRIGGER_FULL = 0.98;
export const RANGE_TRIGGER_RELEASE = 0.02;
export const SECTORS = 8;

export interface RangeState {
  /** Best magnitude reached per sector (sector 0 = right, counter-clockwise on screen: 2 = up, 4 = left, 6 = down). */
  left: number[];
  right: number[];
  lt: 'start' | 'full' | 'done';
  rt: 'start' | 'full' | 'done';
}

export function newRange(): RangeState {
  return { left: new Array(SECTORS).fill(0), right: new Array(SECTORS).fill(0), lt: 'start', rt: 'start' };
}

/** The sector of (x, y) in SDK coordinates (y negative = up). */
export function sectorOf(x: number, y: number): number {
  const a = Math.atan2(-y, x); // screen up = positive angle
  const step = (2 * Math.PI) / SECTORS;
  return Math.floor(((a + 2 * Math.PI + step / 2) % (2 * Math.PI)) / step) % SECTORS;
}

function trig(state: RangeState['lt'], v: number): RangeState['lt'] {
  if (state === 'start' && v >= RANGE_TRIGGER_FULL) return 'full';
  if (state === 'full' && v <= RANGE_TRIGGER_RELEASE) return 'done';
  return state;
}

export function rangeStep(s: RangeState, input: PadInput): RangeState {
  const upd = (best: number[], x: number, y: number) => {
    const m = Math.hypot(x, y);
    if (m < 0.2) return best;
    const i = sectorOf(x, y);
    if (m <= best[i]) return best;
    const next = best.slice();
    next[i] = Math.min(1, m);
    return next;
  };
  const left = upd(s.left, input.axes.lx, input.axes.ly);
  const right = upd(s.right, input.axes.rx, input.axes.ry);
  const lt = trig(s.lt, input.triggers.lt);
  const rt = trig(s.rt, input.triggers.rt);
  if (left === s.left && right === s.right && lt === s.lt && rt === s.rt) return s;
  return { left, right, lt, rt };
}

/** Sectors at RANGE_STICK or more, and whether all 8 are. */
export function stickRange(best: readonly number[]): { reached: number; pass: boolean; text: string } {
  const reached = best.filter((m) => m >= RANGE_STICK).length;
  return { reached, pass: reached === SECTORS, text: `${reached} of ${SECTORS} directions reach the edge` };
}
