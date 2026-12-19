// The drive mode convention (FIVE-FEATURES-DECISIONS section 3): the robot library's Kinetic.driveMode() publishes the
// mode the team's TeleOp really uses on `Drive/Mode` (role driveMode, "field" or "robot", read-only), and names in its
// meta the topic the dashboard writes to ask for a mode (`request`) and, once the code calls Kinetic.driveHeading(...),
// the Reset heading button (`reset`).  Team code still drives; the Drive mode card only asks and shows.
//
// Pure (relative .ts imports only, so node tests can load it); the card is DriveModeWidget.tsx.
import { findTopicByRole, type TopicInfo, type TopicValue } from '../../../shared/protocol.ts';

export type DriveMode = 'field' | 'robot';

/** The robot library's topic names (Kinetic.DRIVE_MODE_TOPIC and the names its meta gives by default). */
export const DRIVE_MODE_TOPIC = 'Drive/Mode';

/** The modes in the card's order, with their words. */
export const DRIVE_MODES: readonly { mode: DriveMode; label: string; short: string }[] = [
  { mode: 'field', label: 'Field-centric', short: 'Field' },
  { mode: 'robot', label: 'Robot-centric', short: 'Robot' },
];

/** "field" or "robot" for a robot value (any case, spaces trimmed), else null. */
export function parseDriveMode(v: unknown): DriveMode | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return s === 'field' || s === 'robot' ? s : null;
}

/** "Field-centric" or "Robot-centric". */
export function driveModeLabel(m: DriveMode): string {
  return m === 'field' ? 'Field-centric' : 'Robot-centric';
}

export interface DriveModeTopics {
  /** The topic with the mode the robot uses (role driveMode, else `Drive/Mode`); undefined when the robot has none. */
  mode: string | undefined;
  /** The writable topic the dashboard writes "field" or "robot" to (meta `request`), when the robot publishes it. */
  request: string | undefined;
  /** The Reset heading button (meta `reset`), when the robot publishes it. */
  reset: string | undefined;
}

/** The drive mode topics the robot publishes now. */
export function driveModeTopics(topics: Readonly<Record<string, TopicInfo>>): DriveModeTopics {
  const mode = findTopicByRole(topics as Record<string, TopicInfo>, 'driveMode') ?? (topics[DRIVE_MODE_TOPIC] ? DRIVE_MODE_TOPIC : undefined);
  if (!mode) return { mode: undefined, request: undefined, reset: undefined };
  const meta = topics[mode]?.meta ?? {};
  const named = (k: 'request' | 'reset'): string | undefined => {
    const n = meta[k];
    return typeof n === 'string' && n && topics[n]?.writable ? n : undefined;
  };
  return { mode, request: named('request'), reset: named('reset') };
}

export interface DriveModeView {
  /** The mode the robot reports, or null while it reports none. */
  reported: DriveMode | null;
  /** A mode the dashboard asked for that the robot code has not applied yet (its next Kinetic.driveMode() call does). */
  pending: DriveMode | null;
}

/**
 * What the card shows: the robot's mode, and a request still waiting in the request topic (the library clears it to ""
 * once it applies it).  A request equal to the mode in use is not pending.
 */
export function driveModeView(
  t: DriveModeTopics,
  values: Readonly<Record<string, TopicValue | undefined>>,
): DriveModeView {
  const reported = t.mode ? parseDriveMode(values[t.mode]) : null;
  const asked = t.request ? parseDriveMode(values[t.request]) : null;
  return { reported, pending: asked && asked !== reported ? asked : null };
}
