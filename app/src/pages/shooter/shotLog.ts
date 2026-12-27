// The shot log: one shot's record, the stored list, and the link to a running practice match.  Older stored shots load
// unchanged.
import type { AllianceId } from '@shared/season';
import { asFieldFrame, type FieldFrame } from '../../field/routePlan';
import type { LegalityRobot } from '../../practice/legality';
import { num } from '../../lib/num';

/** A result word id from the active vocabulary (the pack's, else the generic one); '' = no result chosen yet. */
export type ShotResult = string;

/** The running practice match at the moment of a shot. */
export interface ShotMatch {
  matchId: string;
  /** Match time (s from the start of AUTO). */
  matchS: number;
  /** Period id of the season timing ("auto", "transition", "teleop"). */
  period: string;
}

export interface SessionShot {
  id: number;
  time: number; // Date.now()
  /** The robot's range (in) when recorded; null for a launch row taken while the robot sent no range. */
  rangeIn: number | null;
  /** The target speed (in speedUnit) when recorded; null as for rangeIn. */
  targetTps: number | null;
  actualTps?: number;
  /** The unit of targetTps and actualTps (the robot's when recorded); absent on shots from before 1.9.26. */
  speedUnit?: string;
  dipPct?: number;
  tapedIn: number | null;
  result: ShotResult;
  note: string;
  /** [x, y, headingDeg] in `frame`, from the main pose topic when the shot was recorded. */
  pose?: [number, number, number] | null;
  frame?: FieldFrame;
  poseTopic?: string;
  batteryV?: number | null;
  /** The robot outline used for the launch-area check (from the robot code, the project, or the app settings). */
  robot?: LegalityRobot | null;
  alliance?: AllianceId | null;
  /** true, false, or null ("no launch-area rule", no pose, or no result yet); set when the result is chosen. */
  legal?: boolean | null;
  matchId?: string;
  matchS?: number;
  period?: string;
  /** A launch the robot reported, waiting for the user to choose a result. */
  pending?: boolean;
  /** "+1 <achievement>" was applied on the scorer for this shot. */
  credited?: boolean;
  /** The game piece: the element its launch count names (`pollen`, `nectar:red`), else the robot's predictedPiece topic. */
  piece?: string;
  /** The robot's predictedMiss topic when the shot was recorded, as text ("short", "true"). */
  predictedMiss?: string;
}

/** The link to a running practice match (the Practice page's clock), passed in by the page that shows the session. */
export interface ShotMatchLink {
  /** The match running now, or null. */
  current(): ShotMatch | null;
  /** A shot of the running match was recorded or its result changed (for the match events and the practice record). */
  onShot?(shot: SessionShot): void;
  /** "+1 <achievement>" on the scorer. */
  addAchievement?(achievementId: string, shot: SessionShot): void;
}

/** The localStorage key of the session. */
export const SHOT_SESSION_KEY = 'kinetic.shotSession';

/** The longest piece or prediction text a shot keeps. */
export const MAX_TOPIC_TEXT = 40;

export const finiteOr = (v: unknown, fallback: number | null): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** A topic value or stored field as short text: a string (trimmed), a finite number, or a boolean; '' for anything else. */
export function shortText(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? String(v) : '';
  return t.length > MAX_TOPIC_TEXT ? t.slice(0, MAX_TOPIC_TEXT) : t;
}

function normalizeRobot(v: unknown): LegalityRobot | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const w = num(r.widthIn);
  const l = num(r.lengthIn);
  if (!(w && w > 0 && l && l > 0)) return null;
  const out: LegalityRobot = { widthIn: w, lengthIn: l };
  const b = num(r.bumperIn);
  if (b !== undefined && b >= 0) out.bumperIn = b;
  const t = r.trackingOffset as Record<string, unknown> | undefined;
  const tx = num(t?.xIn);
  const ty = num(t?.yIn);
  if (tx !== undefined && ty !== undefined) out.trackingOffset = { xIn: tx, yIn: ty };
  return out;
}

/**
 * One stored shot as a SessionShot, or null when it is not a shot at all. Shots stored before season packs (no pose,
 * volts, legality, or match fields) load as they are: their result ids are the generic words.
 */
export function normalizeShot(raw: unknown, index = 0): SessionShot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const time = finiteOr(r.time, null) ?? finiteOr(r.id, null);
  if (time === null) return null;
  const shot: SessionShot = {
    id: finiteOr(r.id, null) ?? time + index,
    time,
    rangeIn: finiteOr(r.rangeIn, null),
    targetTps: finiteOr(r.targetTps, null),
    tapedIn: finiteOr(r.tapedIn, null),
    result: typeof r.result === 'string' ? r.result : '',
    note: typeof r.note === 'string' ? r.note : '',
  };
  const actual = num(r.actualTps);
  if (actual !== undefined) shot.actualTps = actual;
  const speedUnit = shortText(r.speedUnit);
  if (speedUnit) shot.speedUnit = speedUnit;
  const dip = num(r.dipPct);
  if (dip !== undefined) shot.dipPct = dip;
  if (Array.isArray(r.pose) && r.pose.length >= 3 && r.pose.slice(0, 3).every((v) => typeof v === 'number' && Number.isFinite(v))) {
    shot.pose = [r.pose[0], r.pose[1], r.pose[2]] as [number, number, number];
  }
  const frame = asFieldFrame(r.frame);
  if (frame) shot.frame = frame;
  if (typeof r.poseTopic === 'string' && r.poseTopic) shot.poseTopic = r.poseTopic;
  const volts = num(r.batteryV);
  if (volts !== undefined) shot.batteryV = volts;
  const robot = normalizeRobot(r.robot);
  if (robot) shot.robot = robot;
  if (r.alliance === 'red' || r.alliance === 'blue') shot.alliance = r.alliance;
  if (typeof r.legal === 'boolean') shot.legal = r.legal;
  else if (r.legal === null) shot.legal = null;
  if (typeof r.matchId === 'string' && r.matchId) {
    shot.matchId = r.matchId;
    const s = num(r.matchS);
    if (s !== undefined) shot.matchS = s;
    if (typeof r.period === 'string' && r.period) shot.period = r.period;
  }
  if (r.pending === true) shot.pending = true;
  if (r.credited === true) shot.credited = true;
  const piece = shortText(r.piece);
  if (piece) shot.piece = piece;
  const predicted = shortText(r.predictedMiss);
  if (predicted) shot.predictedMiss = predicted;
  return shot;
}

/** The stored session as shots: anything that is not a shot is dropped, and ids are kept unique. */
export function normalizeShots(raw: unknown): SessionShot[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionShot[] = [];
  const ids = new Set<number>();
  raw.forEach((item, i) => {
    const s = normalizeShot(item, i);
    if (!s) return;
    while (ids.has(s.id)) s.id += 1;
    ids.add(s.id);
    out.push(s);
  });
  return out;
}
