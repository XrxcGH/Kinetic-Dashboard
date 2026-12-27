// What this robot has for the Vision page (correction C5): a topic with a vision role (or a name
// older robot code publishes for one), a robot camera, or a Limelight; and whether the navigation lists the page
// (pages/index.ts, useNavPages).  The pure parts take plain data, so node tests load this file with the store and the
// camera list stubbed.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { RobotStore } from '../../robot/storeTypes';
import { useRobot, robotRequestsBlocked } from '../../robot/store';
import { isLimelightCamera, useRobotCameras } from '../../widgets/special/robotCameras';
import { VISION_ROLES, type TopicMap } from '../../robot/roles';
import { ROLE_FALLBACK_NAMES, roleMetaOf } from '../../../shared/protocol.ts';

/** A camera as the hello message and /api/info list it (only the name is read here). */
export interface NamedCamera {
  name: string;
}
/** A configured device (only the type and class are read here). */
export interface DeviceLike {
  type?: string;
  className?: string;
}

const ROLE_SET: ReadonlySet<string> = new Set(VISION_ROLES);
const FALLBACK_NAMES: readonly string[] = VISION_ROLES.flatMap((r) => (ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>)[r] ?? []);

/** Whether any topic has one of VISION_ROLES (robot/roles.ts), or is a name older robot code publishes for one. */
export function hasVisionRoleTopic(topics: TopicMap): boolean {
  for (const name in topics) {
    const role = roleMetaOf(topics[name]).role;
    if (typeof role === 'string' && ROLE_SET.has(role)) return true;
  }
  return FALLBACK_NAMES.some((n) => Object.hasOwn(topics, n));
}

/** Whether the robot has a Limelight: a camera named like one, Limelight/ topics, or a Limelight 3A in its configuration. */
export function hasLimelight(topics: TopicMap, cameras: readonly NamedCamera[], devices: readonly DeviceLike[] = []): boolean {
  if (cameras.some((c) => isLimelightCamera(c.name))) return true;
  if (devices.some((d) => d.type === 'Limelight' || /\.Limelight3A$/.test(d.className ?? ''))) return true;
  return Object.keys(topics).some((n) => /^limelight\//i.test(n));
}

/** Whether the robot publishes per-detection arrays: any "<name>/det/id" topic (KineticVision.detection). */
export function hasDetectionTopics(topics: TopicMap): boolean {
  for (const name in topics) if (/\/det\/id$/.test(name)) return true;
  return false;
}

/** Whether the Vision page applies: any vision-role topic, or any robot camera. */
export function visionPageRelevant(topics: TopicMap, cameras: readonly NamedCamera[]): boolean {
  return cameras.length > 0 || hasVisionRoleTopic(topics);
}

/**
 * The navigation's answer: what the robot has while its topic list is in (`live` is not null), otherwise what the
 * last robot had on this laptop (`seen`), otherwise listed: an entry that turns out not to apply leaves the menu, but
 * none appears late and moves the ones below it.
 */
export function visionRelevance(live: boolean | null, seen: boolean | null): boolean {
  return live ?? seen ?? true;
}

/**
 * What a connected robot has, or null while that is not known: a vision-role topic or a camera is a yes at once, and a
 * no needs the robot's answer about its cameras (`camerasRead`), since the hello can come before the robot code adds
 * one.
 */
export function visionNow(live: boolean, roles: boolean, cameras: number, camerasRead: boolean): boolean | null {
  if (!live) return null;
  return roles || cameras > 0 ? true : camerasRead ? false : null;
}

// ------------------------------------------------------------------------------------------------ remembered

// What the last robot that sent its topic list had, remembered on this laptop, so the page and its nav entry stay put
// while the robot is off (like the Shooter & Vision page's).
const SEEN_KEY = 'kinetic.vision.seen';
let seen: boolean | null = (() => {
  try {
    const v = localStorage.getItem(SEEN_KEY);
    return v == null ? null : v === '1';
  } catch {
    return null;
  }
})();
const seenListeners = new Set<() => void>();
function setSeen(v: boolean) {
  if (v === seen) return;
  seen = v;
  try {
    localStorage.setItem(SEEN_KEY, v ? '1' : '0');
  } catch {
    /* private mode */
  }
  seenListeners.forEach((l) => l());
}
function subscribeSeen(l: () => void) {
  seenListeners.add(l);
  return () => {
    seenListeners.delete(l);
  };
}

// The topic checks run on the topic list, which changes far less often than the values: cached per topic map.
const roleMemo = new WeakMap<object, boolean>();
const llMemo = new WeakMap<object, boolean>();
const detMemo = new WeakMap<object, boolean>();
function rolesOf(s: RobotStore): boolean {
  let hit = roleMemo.get(s.topics);
  if (hit === undefined) roleMemo.set(s.topics, (hit = hasVisionRoleTopic(s.topics)));
  return hit;
}
function limelightTopicsOf(s: RobotStore): boolean {
  let hit = llMemo.get(s.topics);
  if (hit === undefined) llMemo.set(s.topics, (hit = hasLimelight(s.topics, [], s.devices?.devices ?? [])));
  return hit;
}

function detectionsOf(s: RobotStore): boolean {
  let hit = detMemo.get(s.topics);
  if (hit === undefined) detMemo.set(s.topics, (hit = hasDetectionTopics(s.topics)));
  return hit;
}

export interface VisionSources {
  /** The page applies to this robot (or the last one). */
  relevant: boolean;
  /** The robot has a Limelight (live only). */
  limelight: boolean;
  /** Connected to a robot whose topic list is in. */
  live: boolean;
  /** Competition mode is on: Kinetic makes no robot requests. */
  blocked: boolean;
  /**
   * Live, and the robot lists a camera or publishes a vision-role topic (vision code whose webcam has no stream yet):
   * the Cameras and Health cards' rule.
   */
  cameras: boolean;
  /** Live, and the robot publishes per-detection arrays ("<name>/det/id"): the Detections card's rule. */
  detections: boolean;
}

/** What this robot has for the Vision page.  `watchCameras` keeps the robot's camera list fresh (the page itself). */
export function useVisionSources(watchCameras = false): VisionSources {
  const live = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.topicsListed);
  const roles = useRobot((s) => (s.status === 'connected' && s.topicsListed ? rolesOf(s) : false));
  const llTopics = useRobot((s) => (s.status === 'connected' && s.topicsListed ? limelightTopicsOf(s) : false));
  const detTopics = useRobot((s) => (s.status === 'connected' && s.topicsListed ? detectionsOf(s) : false));
  const blocked = useRobot(robotRequestsBlocked);
  // The camera list is read once after each connection, also for the menu alone; useRobotCameras gives the hello's own
  // list until then.
  const helloCameras = useRobot((s) => s.hello?.cameras);
  const [waiting, setWaiting] = useState(false);
  const cameras = useRobotCameras(watchCameras || waiting);
  const camerasRead = live && cameras !== helloCameras;
  const remembered = useSyncExternalStore(subscribeSeen, () => seen);
  const now = visionNow(live, roles, cameras.length, camerasRead);
  useEffect(() => setWaiting(live && now === null), [live, now]);
  useEffect(() => {
    if (now != null) setSeen(now);
  }, [now]);
  const limelight = live && (llTopics || hasLimelight({}, cameras));
  const hasCameras = now === true;
  const detections = live && detTopics;
  return useMemo(
    () => ({ relevant: visionRelevance(now, remembered), limelight, live, blocked, cameras: hasCameras, detections }),
    [now, remembered, limelight, live, blocked, hasCameras, detections],
  );
}

/** Whether the navigation lists the Vision page: the robot (or the last one) has a vision-role topic or a camera. */
export function useVisionPageRelevant(): boolean {
  return useVisionSources(false).relevant;
}
