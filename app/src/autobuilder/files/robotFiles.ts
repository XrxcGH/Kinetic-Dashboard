// The robot's Auto Builder files over HTTP, and the versions of them that were seen here this session.
import { autoFileHash, HTTP_ENDPOINTS, type RobotAutoDeleteResult, type RobotAutoList, type RobotAutoPutResult } from '@shared/protocol';
import { robotHttpUrl } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { withoutSecondNames } from '../ioCore';
import { useAutoBuilder, type HistoryKey } from '../store';
import { relOf } from './fileText';

const ROBOT_TIMEOUT_MS = 8000;

export function robotAddress(): string {
  const { host, port } = useRobot.getState();
  return `${host}:${port}`;
}

export function robotConnected(): boolean {
  const r = useRobot.getState();
  return r.status === 'connected' && r.source === 'live';
}

// ------------------------------------------------------------------------------------------------ robot HTTP

export async function robotFetch(rel: string | null, init?: RequestInit): Promise<Response> {
  // Competition mode: no robot request at all (the usual "not connected" error).
  if (robotRequestsBlocked()) throw new Error('Not connected to the robot: competition mode is on in Settings');
  const path = rel === null ? HTTP_ENDPOINTS.autos : `${HTTP_ENDPOINTS.autosFile}?path=${encodeURIComponent(rel)}`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), ROBOT_TIMEOUT_MS);
  let res: Response;
  try {
    const r = await fetch(robotHttpUrl(path), { ...init, cache: 'no-store', signal: ctrl.signal });
    // The body is read here, so the time limit also covers a link that drops halfway.
    const body = await r.arrayBuffer();
    res = new Response(body.byteLength ? body : null, r); // a 204 refuses any body, also an empty one
  } catch {
    throw new Error(`Could not reach the robot at ${robotAddress()}`);
  } finally {
    window.clearTimeout(timer);
  }
  if (!res.ok) {
    let text = '';
    try {
      text = (await res.text()).trim();
    } catch {
      /* no body */
    }
    // An older Kinetic library answers every /api/autos path with "Not found: <path>" (no Auto Builder endpoints).
    if (res.status === 404 && (rel === null || text.startsWith('Not found: /api/autos'))) {
      throw new Error('The robot code does not include the Auto Builder runtime (update the Kinetic library)');
    }
    throw new Error(text || `The robot answered ${res.status}`);
  }
  return res;
}

export async function robotList(): Promise<RobotAutoList> {
  const r = await robotFetch(null);
  const v = (await r.json()) as RobotAutoList;
  if (!v || !Array.isArray(v.files)) throw new Error('The robot sent an unexpected file list');
  return { ...v, files: withoutSecondNames(v.files) };
}

/** The robot's JSON answer, or `done` when it answered with no body (204). */
async function answerOr<T>(r: Response, done: T): Promise<T> {
  const text = await r.text();
  return text ? (JSON.parse(text) as T) : done;
}

/**
 * Versions of the files that were open here or sent from here this session.  When the robot still has one of them, a
 * difference is the user's own edit, not someone else's work.
 */
export const seenVersions = new Set<string>();
export const versionKey = (rel: string, hash: string) => `${hash} ${rel}`;
useAutoBuilder.subscribe((s, prev) => {
  if (s.savedHashes === prev.savedHashes) return;
  for (const [k, hash] of Object.entries(s.savedHashes)) seenVersions.add(versionKey(relOf(k as HistoryKey), hash));
});

export async function robotRead(rel: string): Promise<string> {
  const text = await (await robotFetch(rel)).text();
  seenVersions.add(versionKey(rel, autoFileHash(text)));
  return text;
}

export async function robotWrite(rel: string, text: string): Promise<RobotAutoPutResult> {
  const r = await robotFetch(rel, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
  seenVersions.add(versionKey(rel, autoFileHash(text)));
  return answerOr<RobotAutoPutResult>(r, { ok: true, path: rel, size: text.length, mtime: 0, hash: autoFileHash(text) });
}

export async function robotDelete(rel: string): Promise<RobotAutoDeleteResult> {
  const r = await robotFetch(rel, { method: 'DELETE' });
  return answerOr<RobotAutoDeleteResult>(r, { ok: true, path: rel, deleted: true, apkCopy: false });
}

/** This connection to a robot, '' when there is none: what a robot said counts only until this changes. */
export const robotLinkKey = (r = useRobot.getState()): string => (r.status === 'connected' && r.source === 'live' ? `${r.host}:${r.port} ${r.connectedSince}` : '');
