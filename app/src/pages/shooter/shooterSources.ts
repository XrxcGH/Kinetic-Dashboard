// What this robot has for the Shooter & Vision page (a camera or vision topics, a shot table, a flywheel), and
// whether the navigation lists the page (pages/index.ts).
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { RobotStore } from '../../robot/storeTypes';
import { useRobot } from '../../robot/store';
import { isLimelightCamera } from '../../widgets/special/robotCameras';
import { LIMELIGHT_DEFAULTS } from '../../widgets/special/LimelightWidget';
import { FLYWHEEL_DEFAULTS } from '../../widgets/special/TunerWidgets';
import { guessShooterTopics } from '../../tuning/shooterTopics';
import { findShotTable, hasFlywheelGains } from '../../robot/discover';
import { shooterGroup, visionGroups } from '../../robot/roles';
import { autoVisionPrefix, hasVisionSource } from '../../widgets/special/visionTopics';
import { PAGE_KEY } from '../../lib/storage';

export interface ShooterSources {
  /** A robot camera, topics with vision roles, or topics of vision code (Limelight/, Vision/, AprilTag/...). */
  vision: boolean;
  /** Topics under the readout prefix (Limelight/ by default) or with vision roles in its camera group, or another
   *  camera the readout finds by itself: the aim readout has something to show. */
  readout: boolean;
  /** A camera or topics that are the Limelight's. */
  limelight: boolean;
  /** A shot table tunable (SHOT_TABLE, or a double[][] named like one). */
  shotTable: boolean;
  /** A shooter mechanism group (by role), flywheel topics (Shooter/VelocityTps or this robot's own), or flywheel gains. */
  flywheel: boolean;
}
const NONE: ShooterSources = { vision: false, readout: false, limelight: false, shotTable: false, flywheel: false };
const KEYS = Object.keys(NONE) as (keyof ShooterSources)[];
const anySource = (s: ShooterSources) => s.vision || s.shotTable || s.flywheel;

const VISION_TOPIC = /^(limelight|vision|apriltags?|camera|photon\w*)\//i;

// Computed from the topic list, the tunables, and hello, which change far less often than the values: cached per
// set of references, so the store selector below stays cheap at the data rate.
const memos = new Map<string, { topics: unknown; tunables: unknown; hello: unknown; out: ShooterSources }>();
function computeSources(s: RobotStore, prefix: string): ShooterSources {
  const memo = memos.get(prefix);
  if (memo && s.topics === memo.topics && s.tunableById === memo.tunables && s.hello === memo.hello) return memo.out;
  const names = Object.keys(s.topics);
  const cams = s.hello?.cameras ?? [];
  const pre = prefix.trim();
  const readout = !!pre && hasVisionSource(s.topics, autoVisionPrefix(s.topics, pre));
  const limelight = names.some((n) => /^limelight\//i.test(n)) || cams.some((c) => isLimelightCamera(c.name));
  const vision = readout || limelight || cams.length > 0 || visionGroups(s.topics).length > 0 || names.some((n) => VISION_TOPIC.test(n));
  const shotTable = !!findShotTable(s.tunableById);
  const g = guessShooterTopics(s.topics);
  // A mechanism named like a shooter, or gains named like a flywheel's: an arm's or a lift's PIDF does not make a shooter.
  const flywheel =
    !!shooterGroup(s.topics) || names.includes(FLYWHEEL_DEFAULTS.measTopic) || (!!g.target && !!g.actual) || hasFlywheelGains(s.tunableById);
  const out = { vision, readout, limelight, shotTable, flywheel };
  if (memos.size > 8) memos.clear();
  memos.set(prefix, { topics: s.topics, tunables: s.tunableById, hello: s.hello, out });
  return out;
}
const encode = (s: ShooterSources) => KEYS.map((k) => (s[k] ? '1' : '0')).join('');
const decode = (bits: string): ShooterSources => Object.fromEntries(KEYS.map((k, i) => [k, bits[i] === '1'])) as unknown as ShooterSources;

// What the last robot that sent its topic list had, remembered on this laptop, so the page and its nav entry stay put
// while the robot is off (and appear at start-up for a team that has a shooter).
const SEEN_KEY = 'kinetic.shooter.seen';
let seenBits: string | null = (() => {
  try {
    const bits = localStorage.getItem(SEEN_KEY);
    if (bits != null) return bits;
    // A laptop that used this page before the page became optional keeps it until a robot says otherwise.
    const usedBefore =
      localStorage.getItem(PAGE_KEY) === 'shooter' ||
      ['camera', 'limelight', 'shotTable', 'flywheel', 'trajectory', 'tunerOpMode'].some((k) => localStorage.getItem(`kinetic.shooter.${k}`) != null);
    return usedBefore ? encode({ vision: true, readout: true, limelight: true, shotTable: true, flywheel: true }) : null;
  } catch {
    return null;
  }
})();
const seenListeners = new Set<() => void>();
function setSeen(bits: string) {
  if (bits === seenBits) return;
  seenBits = bits;
  try {
    localStorage.setItem(SEEN_KEY, bits);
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

/**
 * What this robot has for the page.  While connected (after the topic list arrived) it is what the robot publishes;
 * otherwise what the last robot had.  `known` is false when there is neither.
 */
export function useShooterSources(prefix = LIMELIGHT_DEFAULTS.prefix): ShooterSources & { live: boolean; known: boolean } {
  const live = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.topicsListed);
  const bits = useRobot((s) => (s.status === 'connected' && s.topicsListed ? encode(computeSources(s, prefix)) : ''));
  const seen = useSyncExternalStore(subscribeSeen, () => seenBits);
  useEffect(() => {
    if (live && bits) setSeen(bits);
  }, [live, bits]);
  const use = bits || seen;
  return useMemo(() => ({ ...(use ? decode(use) : NONE), live: !!bits, known: !!use }), [use, bits]);
}

/** Whether the navigation should list this page: the robot (or the last one) has a camera, vision, a shot table, or a flywheel. */
export function useShooterPageRelevant(): boolean {
  return anySource(useShooterSources());
}
