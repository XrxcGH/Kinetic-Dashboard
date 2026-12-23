// Which cards show a value from a connection that is gone, and since when (WidgetFrame marks them: "Last value, 0:20
// ago").  One rule for every widget: a card is old when nothing it shows arrived since the link was lost, and live again
// with the first of its values after a reconnect.  A card with no value has its own empty state and is never old.
import { ANY_VALUES, LOGS, TELEMETRY, TUNABLES, type Contact } from '../robot/contact';

/**
 * Cards that never show an old robot value: the inputs say "Waiting for the robot" while it is not connected, and these
 * others show their own state (the OpMode, the match clock, the connection, a camera stream).
 */
const NEVER_OLD: ReadonlySet<string> = new Set([
  'number-slider', 'number-input', 'toggle-switch', 'toggle-button', 'text-input', 'chooser', 'split-chooser', 'button', 'action-button', 'tunable',
  'chooserGroup', 'driveMode', 'input-group', 'match-timer', 'opmode-control', 'robot-status', 'camera',
]);

/** Cards that show something other than topics. */
const OTHER_SOURCE: Readonly<Record<string, string>> = { telemetry: TELEMETRY, log: LOGS, alerts: LOGS, tunableList: TUNABLES, shotTable: TUNABLES };

/** Cards whose colors are data (a robot value, or the only way to tell lines apart): they keep them when old. */
const COLOR_IS_DATA: ReadonlySet<string> = new Set([
  'color-view', 'multi-color-view', 'graph', 'sparkline', 'field', 'field3d', 'linkPower', 'mechanismView', 'wheelVectors', 'flywheelTuner', 'pidTuner',
  'trajectory',
]);

export function colorIsData(type: string): boolean {
  return COLOR_IS_DATA.has(type);
}

/**
 * When this card's newest value was last live (performance.now() ms), or null while the card is live, has no value, or
 * never shows one.  `topics` are the topics it names; a card that finds its data by itself names none and goes by the
 * robot's values as a whole.
 */
export function cardOldSince(type: string, topics: readonly string[], values: Record<string, unknown>, contact: Pick<Contact, 'oldSince'>): number | null {
  if (NEVER_OLD.has(type)) return null;
  const other = OTHER_SOURCE[type];
  if (other) return contact.oldSince([other]);
  if (!topics.length) return contact.oldSince([ANY_VALUES]);
  return contact.oldSince(topics.filter((t) => values[t] !== undefined));
}
