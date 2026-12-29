// What the optimizer panel remembers on this laptop, per location (project folder, robot, or not saved yet): its
// settings, and the time each optimized path had, for the "slower than optimized" line of the path panel.
import { autoFileHash, type KPath, type KProject } from '@shared/protocol';
import { own } from '../../../lib/own';
import { serializePath } from '../../modelSerialize';
import type { StorageLocation } from '../../store';
import { EXTRA_ROOM_IN, MAX_EXTRA_ROOM_IN, type HeadingRule, type OptimizeOptions } from '../types';

export interface PoseChoice {
  on: boolean;
  radiusIn: number;
  heading: HeadingRule;
}

export interface PanelSettings {
  options: OptimizeOptions;
  /** By pose id. */
  poses: Record<string, PoseChoice>;
}

interface DoneRecord {
  timeS: number;
  /** What else decides the time (limitsHash). */
  limits: string;
  /** The path as it was before: after an Undo, the panel says nothing. */
  was: string;
}

interface Memory {
  settings: PanelSettings;
  done: Record<string, DoneRecord>;
}

/** Slower than this (s) shows the line in the path panel. */
export const SLOWER_S = 0.05;
export const MAX_RADIUS_IN = 24;

export const defaultSettings = (): PanelSettings => ({ options: { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: EXTRA_ROOM_IN }, poses: {} });
export const defaultPose = (): PoseChoice => ({ on: false, radiusIn: 6, heading: { kind: 'keep' } });

const keyFor = (loc: StorageLocation) => `kinetic.ab.optimize.${loc.kind === 'project' ? loc.root : loc.kind}`;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

function readHeading(v: unknown): HeadingRule {
  if (isRec(v) && v.kind === 'turn') return { kind: 'turn', maxDeg: num(v.maxDeg, 0, 180, 15) };
  if (isRec(v) && v.kind === 'aim' && Number.isFinite(v.x) && Number.isFinite(v.y)) return { kind: 'aim', x: v.x as number, y: v.y as number };
  return { kind: 'keep' };
}

export function loadMemory(loc: StorageLocation): Memory {
  const out: Memory = { settings: defaultSettings(), done: {} };
  try {
    const v: unknown = JSON.parse(localStorage.getItem(keyFor(loc)) || 'null');
    if (!isRec(v)) return out;
    const s = isRec(v.settings) ? v.settings : {};
    const o = isRec(s.options) ? s.options : {};
    for (const k of ['curves', 'waypoints', 'turnTiming', 'heldStretches'] as const) if (typeof o[k] === 'boolean') out.settings.options[k] = o[k];
    out.settings.options.extraRoomIn = num(o.extraRoomIn, 0, MAX_EXTRA_ROOM_IN, EXTRA_ROOM_IN);
    for (const [id, p] of Object.entries(isRec(s.poses) ? s.poses : {}))
      if (isRec(p)) out.settings.poses[id] = { on: p.on === true, radiusIn: num(p.radiusIn, 0, MAX_RADIUS_IN, 6), heading: readHeading(p.heading) };
    for (const [name, d] of Object.entries(isRec(v.done) ? v.done : {}))
      if (isRec(d) && typeof d.timeS === 'number' && typeof d.limits === 'string' && typeof d.was === 'string') out.done[name] = { timeS: d.timeS, limits: d.limits, was: d.was };
  } catch {
    /* damaged or blocked storage: the defaults */
  }
  return out;
}

function save(loc: StorageLocation, m: Memory) {
  try {
    localStorage.setItem(keyFor(loc), JSON.stringify(m));
  } catch {
    /* storage blocked: nothing to remember */
  }
}

export function saveSettings(loc: StorageLocation, settings: PanelSettings) {
  save(loc, { ...loadMemory(loc), settings });
}

/** What decides a path's time besides its shape: the robot, the limits, the zones, and the speeds at both ends. */
export function limitsHash(path: KPath, project: KProject): string {
  return autoFileHash(
    JSON.stringify([
      project.robot,
      project.batteryScale,
      path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints,
      path.constraintZones,
      path.idealStartingState.velocityIn,
      path.goalEndState.velocityIn,
      path.holonomic ?? project.holonomic,
      path.reversed,
    ]),
  );
}

const shapeHash = (path: KPath) => autoFileHash(serializePath(path));

export function rememberDone(loc: StorageLocation, project: KProject, changes: { before: KPath; after: KPath; timeS: number }[]) {
  const m = loadMemory(loc);
  for (const c of changes) m.done[c.after.name] = { timeS: c.timeS, limits: limitsHash(c.after, project), was: shapeHash(c.before) };
  save(loc, m);
}

/** Seconds this path now takes more than when it was optimized, or null when there is nothing to say. */
export function slowerThanOptimized(loc: StorageLocation, path: KPath, project: KProject, timeS: number): number | null {
  const d = own(loadMemory(loc).done, path.name);
  if (!d) return null;
  const more = timeS - d.timeS;
  return more >= SLOWER_S && d.limits === limitsHash(path, project) && d.was !== shapeHash(path) ? more : null;
}
