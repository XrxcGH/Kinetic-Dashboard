// The robot's cameras: the list, kept fresh while a view is on screen, and which camera a view shows first.
import { useEffect, useSyncExternalStore } from 'react';
import { HTTP_ENDPOINTS, type CameraInfo, type HelloMsg } from '@shared/protocol';
import { robotHttpUrl } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { topicGroup } from '../../robot/roles';
import { camerasChanged, parseCameraList } from '../../pages/vision/streamStats';
import { CAMERA_DEFAULTS } from './cameraConfig';
import { isLimelightName } from './visionTopics';

/** Whether a robot camera is the Limelight (the library names it "Limelight"). */
export function isLimelightCamera(name: string | undefined): boolean {
  return isLimelightName(name);
}

// The hello message lists the cameras once, at connect.  The library can add one later (the Limelight appears when
// the hardware map with a Limelight 3A is attached, at OpMode INIT), so while a robot camera view is on screen the
// list is read again from /api/info: right away, after OpMode changes, and every 15 s, or every 2 s while a view that
// shows the live counters (the Vision page's Cameras card) is on screen.  While the window is hidden nothing is read;
// when it shows again the list is read at once (the live counters do not wait up to 15 s) and then on the normal
// schedule.  Each answer keeps every camera's stream caps and live counters
// (streamStats.parseCameraList), so a camera listed without counters loses its older ones.  One poller serves every
// view.
type CameraList = { hello: HelloMsg; list: CameraInfo[] };
let fetchedCameras: CameraList | null = null;
const cameraListeners = new Set<() => void>();
let pollInflight = false;

// <camera-poller> The poller's schedule, with its timers, visibility, and read injected (no imports and no JSX in this
// block: app/tests/vision/cameraPoller.test.mjs loads it on its own).
/** The camera list's refresh period, and the live counters' (milliseconds). */
export const LIST_MS = 15_000;
export const LIVE_MS = 2000;

/** The next read's delay: none without a user or while the window is hidden, else LIVE_MS with a live view, else LIST_MS. */
export function cameraPollDelay(users: number, liveUsers: number, hidden: boolean): number | null {
  if (users <= 0 || hidden) return null;
  return liveUsers > 0 ? LIVE_MS : LIST_MS;
}

export interface CameraPollerDeps {
  /** One read of the camera list (it skips itself while another read runs). */
  read(): Promise<void>;
  /** document.hidden. */
  isHidden(): boolean;
  /** Adds or removes the one visibilitychange listener. */
  listen(cb: () => void): void;
  unlisten(cb: () => void): void;
  setTimer(cb: () => void, ms: number): number;
  clearTimer(id: number | undefined): void;
  /** Called when the first view starts watching, and when the last one leaves. */
  onFirstUser?(): void;
  onLastUser?(): void;
}

export interface CameraPoller {
  /** A view starts watching (live: it shows the live counters); call the answer when it leaves. */
  start(live: boolean): () => void;
  /** Views watching, live ones, and whether the visibility listener is on (for the tests). */
  readonly users: number;
  readonly liveUsers: number;
  readonly listening: boolean;
}

export function createCameraPoller(d: CameraPollerDeps): CameraPoller {
  let users = 0;
  let liveUsers = 0;
  let listening = false;
  let timer: number | undefined;
  const schedule = () => {
    d.clearTimer(timer);
    timer = undefined;
    const ms = cameraPollDelay(users, liveUsers, d.isHidden());
    if (ms == null) return;
    timer = d.setTimer(() => {
      timer = undefined;
      void d.read().finally(schedule);
    }, ms);
  };
  const readNow = () => {
    if (d.isHidden()) return;
    void d.read().finally(schedule);
  };
  // Hidden: the timer stops (schedule finds no delay).  Visible again: one read at once, then the normal schedule.
  const onVisibility = () => {
    if (users === 0) return;
    if (d.isHidden()) schedule();
    else {
      d.clearTimer(timer);
      timer = undefined;
      readNow();
    }
  };
  return {
    start(live) {
      const first = users++ === 0;
      const firstLive = live && liveUsers++ === 0;
      if (first) {
        d.listen(onVisibility);
        listening = true;
        d.onFirstUser?.();
      }
      if ((first || firstLive) && !d.isHidden()) void d.read();
      schedule();
      let left = false;
      return () => {
        if (left) return;
        left = true;
        if (live) liveUsers--;
        if (--users === 0) {
          d.unlisten(onVisibility);
          listening = false;
          d.onLastUser?.();
        }
        schedule();
      };
    },
    get users() {
      return users;
    },
    get liveUsers() {
      return liveUsers;
    },
    get listening() {
      return listening;
    },
  };
}
// </camera-poller>

async function refreshCameras() {
  const st = useRobot.getState();
  const hello = st.hello;
  if (pollInflight || !hello || st.status !== 'connected' || st.source !== 'live' || robotRequestsBlocked(st)) return;
  pollInflight = true;
  try {
    const r = await fetch(robotHttpUrl(HTTP_ENDPOINTS.info), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!r.ok) return;
    const j = (await r.json()) as { cameras?: unknown };
    if (!Array.isArray(j?.cameras) || useRobot.getState().hello !== hello) return;
    const list = parseCameraList(j.cameras);
    if (fetchedCameras?.hello !== hello || camerasChanged(fetchedCameras.list, list)) {
      fetchedCameras = { hello, list };
      cameraListeners.forEach((l) => l());
    }
  } catch {
    /* an older robot library or a slow network: keep the hello list */
  } finally {
    pollInflight = false;
  }
}

let pollUnsub: (() => void) | undefined;
const cameraPoller = createCameraPoller({
  read: refreshCameras,
  isHidden: () => document.hidden,
  listen: (cb) => document.addEventListener('visibilitychange', cb),
  unlisten: (cb) => document.removeEventListener('visibilitychange', cb),
  setTimer: (cb, ms) => window.setTimeout(cb, ms),
  clearTimer: (id) => window.clearTimeout(id),
  // A new hello or OpMode state lists cameras the library may have added (not while the window is hidden).
  onFirstUser: () => {
    pollUnsub = useRobot.subscribe((s, p) => {
      if (s.hello !== p.hello || s.opModeState?.state !== p.opModeState?.state) {
        window.setTimeout(() => {
          if (!document.hidden) void refreshCameras();
        }, 1500);
      }
    });
  },
  onLastUser: () => {
    pollUnsub?.();
    pollUnsub = undefined;
  },
});

function subscribeCameras(l: () => void) {
  cameraListeners.add(l);
  return () => {
    cameraListeners.delete(l);
  };
}

/**
 * The robot's cameras (empty while not connected), with their stream caps and live counters when the robot reports
 * them.  `watch` keeps the list fresh while the caller is on screen; `live` reads it every 2 s for the live counters.
 */
export function useRobotCameras(watch = true, live = false): CameraInfo[] {
  const hello = useRobot((s) => s.hello);
  const fetched = useSyncExternalStore(subscribeCameras, () => fetchedCameras);
  useEffect(() => (watch ? cameraPoller.start(live) : undefined), [watch, live]);
  if (!hello) return EMPTY;
  if (fetched && fetched.hello === hello) return fetched.list;
  return hello.cameras ?? EMPTY;
}
const EMPTY: CameraInfo[] = [];

/**
 * The robot cameras to try, in order: the one named `preferred` alone when the robot has it, otherwise every camera
 * with the team's own cameras before the Limelight (the library registers the Limelight by itself).  A `hint` (a camera
 * group, such as the group of the marker's tx topic) puts the camera of that name first, so a Limelight readout shows
 * the Limelight's picture, not a webcam's.
 */
export function cameraCandidates(list: CameraInfo[], preferred: string | undefined, hint?: string): CameraInfo[] {
  const want = preferred?.trim().toLowerCase();
  const named = want ? list.find((c) => c.name.toLowerCase() === want) : undefined;
  if (named) return [named];
  const ordered = [...list.filter((c) => !isLimelightCamera(c.name)), ...list.filter((c) => isLimelightCamera(c.name))];
  const h = hint?.trim().toLowerCase();
  const first = h ? ordered.find((c) => c.name.toLowerCase() === h) : undefined;
  return first ? [first, ...ordered.filter((c) => c !== first)] : ordered;
}

/**
 * The camera group a tx topic names, for cameraCandidates' hint: its meta.group, else its first name folder
 * ("Webcam/tx" is "Webcam").  The built-in name counts as automatic (no hint), because then the marker follows the
 * shown camera's own topics instead.
 */
export function cameraHintOf(topics: Parameters<typeof topicGroup>[0], txTopic: string | undefined, builtIn: string = CAMERA_DEFAULTS.txTopic): string | undefined {
  const tx = (txTopic ?? '').trim();
  if (!tx || tx === builtIn) return undefined;
  return topicGroup(topics, tx);
}
