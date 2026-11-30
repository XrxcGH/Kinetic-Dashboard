// Pose history for the field and odometry widgets, kept outside React (ring buffer per pose topic).
// It listens to every 'values' message: any topic of kind 'pose' (or a name passed to trackPose) whose value is
// [x, y, heading] is appended with the robot timestamp.  Also keeps the total distance traveled per topic.
import { onRobotMessage, robotNowMs, useRobot } from '../robot/store';

export interface PosePoint {
  t: number; // robot ms
  x: number;
  y: number;
  h: number;
}

const MAX_POINTS = 8000;
const KEEP_MS = 180_000;

const trails = new Map<string, PosePoint[]>();
const travel = new Map<string, number>();
const extra = new Set<string>();
/** Pose of each topic when the last OpMode started (state became RUNNING), or set by hand. */
const startPoses = new Map<string, PosePoint>();
let version = 0;
let started = false;

function isPoseTopic(name: string): boolean {
  if (extra.has(name)) return true;
  return useRobot.getState().topics[name]?.kind === 'pose';
}

function push(name: string, t: number, v: unknown) {
  if (!Array.isArray(v) || v.length < 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number') return;
  const x = v[0] as number;
  const y = v[1] as number;
  const h = typeof v[2] === 'number' ? (v[2] as number) : 0;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  let arr = trails.get(name);
  if (!arr) {
    arr = [];
    trails.set(name, arr);
  }
  const last = arr[arr.length - 1];
  if (last) {
    if (t < last.t) {
      // robot clock restarted
      arr.length = 0;
    } else {
      const d = Math.hypot(x - last.x, y - last.y);
      // ignore teleports (pose reset): more than 60 in between two samples
      if (d < 60) travel.set(name, (travel.get(name) ?? 0) + d);
    }
  }
  arr.push({ t, x, y, h });
  if (arr.length > MAX_POINTS || t - arr[0].t > KEEP_MS) {
    let drop = Math.max(0, arr.length - MAX_POINTS);
    while (drop < arr.length && t - arr[drop].t > KEEP_MS) drop++;
    arr.splice(0, Math.max(drop, 1));
  }
  version++;
}

function ensureStarted() {
  if (started) return;
  started = true;
  let lastState = '';
  onRobotMessage((msg) => {
    if (msg.t === 'opmodeState') {
      if (msg.state === 'RUNNING' && lastState !== 'RUNNING') {
        for (const [name, arr] of trails) if (arr.length) startPoses.set(name, arr[arr.length - 1]);
        version++;
      }
      lastState = msg.state;
      return;
    }
    if (msg.t !== 'values') return;
    for (const name in msg.v) if (isPoseTopic(name)) push(name, msg.ts, msg.v[name]);
  });
}

/** Starts recording a topic even if the robot did not mark it as kind 'pose' (e.g. a vision pose). */
export function trackPose(name: string) {
  ensureStarted();
  if (name) extra.add(name);
}

export function getTrail(name: string): PosePoint[] {
  ensureStarted();
  return trails.get(name) ?? [];
}

/** Total inches traveled by a pose topic since the app started listening (teleports ignored). */
export function getTravel(name: string): number {
  ensureStarted();
  return travel.get(name) ?? 0;
}

export function getStartPose(name: string): PosePoint | undefined {
  return startPoses.get(name);
}

/** Marks the current pose of a topic (or every pose topic) as the start pose. */
export function markStartPose(name?: string) {
  for (const [n, arr] of trails) if ((!name || n === name) && arr.length) startPoses.set(n, arr[arr.length - 1]);
  version++;
}

export function clearStartPoses() {
  startPoses.clear();
  version++;
}

export function latestPose(name: string): PosePoint | undefined {
  const arr = trails.get(name);
  return arr && arr.length ? arr[arr.length - 1] : undefined;
}

export function clearTrails(name?: string) {
  if (name) trails.delete(name);
  else trails.clear();
  version++;
}

/** Changes whenever any trail changes (cheap "dirty" check for canvases). */
export function trailVersion(): number {
  ensureStarted();
  return version;
}

/** Robot-frame speed estimate (in/s) of a pose topic from its last samples (~0.25 s window). */
export function poseSpeed(name: string): { speed: number; omegaDegS: number } | null {
  const arr = trails.get(name);
  if (!arr || arr.length < 2) return null;
  const last = arr[arr.length - 1];
  // Only changed values are sent: no new sample for a while means the robot is standing still.
  const now = robotNowMs();
  if (now > 0 && now - last.t > 400) return { speed: 0, omegaDegS: 0 };
  let i = arr.length - 2;
  while (i > 0 && last.t - arr[i].t < 250) i--;
  const first = arr[i];
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0) return null;
  let dh = last.h - first.h;
  while (dh > Math.PI) dh -= 2 * Math.PI;
  while (dh < -Math.PI) dh += 2 * Math.PI;
  return { speed: Math.hypot(last.x - first.x, last.y - first.y) / dt, omegaDegS: (dh * 180) / Math.PI / dt };
}

ensureStarted();
