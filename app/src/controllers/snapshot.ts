// Robot gamepad snapshots: decode the double[13] value of Kinetic/Gamepad1|2,
// map the SDK type name to a family, and derive the status chip.  Pure: node --test loads it and checks it against
// app/tests/fixtures/gamepad-snapshot.json (shared with the Java GamepadSnapshot test).
import type { ControlId } from '@shared/protocol';
import type { PadInput } from './types';
import { GAMEPAD_BITS, GAMEPAD_FLAGS, GAMEPAD_SNAPSHOT_LENGTH, GAMEPAD_SNAPSHOT_VERSION, MATCH_RULES } from '../../shared/protocol.ts';
import { isControlId } from './controlIds.ts';

export { familyFromType } from './families.ts';

export interface SnapshotFlags {
  /** A controller is assigned to this user on the Driver Station (gamepad.id != -1). */
  assigned: boolean;
  /** A Kinetic virtual gamepad (any app window) is driving this slot. */
  injected: boolean;
  /** gamepad.id == -2 (a synthetic pad). */
  synthetic: boolean;
  /** No active OpMode on the robot, so it has no gamepads to read. */
  noOpMode: boolean;
}

export type DecodedSnapshot =
  | { status: 'ok'; input: PadInput; bits: string[]; flags: SnapshotFlags }
  /** A different layout version or length: "Update Kinetic or the robot library so they match". */
  | { status: 'unsupported' }
  /** No value (undefined, null, or not an array). */
  | { status: 'none' };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function decodeSnapshot(value: unknown): DecodedSnapshot {
  if (!Array.isArray(value)) return { status: 'none' };
  if (value.length !== GAMEPAD_SNAPSHOT_LENGTH || value[0] !== GAMEPAD_SNAPSHOT_VERSION) return { status: 'unsupported' };
  const v = value.map(num);
  const word = Math.max(0, Math.floor(v[7]));
  const bits: string[] = [];
  const buttons: Partial<Record<ControlId, boolean>> = {};
  GAMEPAD_BITS.forEach((name, i) => {
    // up to 2^21: exact in a double; Math.floor(word / 2^i) % 2 avoids 32-bit bitwise limits
    const on = Math.floor(word / 2 ** i) % 2 === 1;
    if (on) bits.push(name);
    if (isControlId(name)) buttons[name] = on;
  });
  const fl = Math.max(0, Math.floor(v[12]));
  const flag = (bit: number) => Math.floor(fl / bit) % 2 === 1;
  const flags: SnapshotFlags = {
    assigned: flag(GAMEPAD_FLAGS.assigned),
    injected: flag(GAMEPAD_FLAGS.injected),
    synthetic: flag(GAMEPAD_FLAGS.synthetic),
    noOpMode: flag(GAMEPAD_FLAGS.noOpMode),
  };
  const touch: NonNullable<PadInput['touch']> = {};
  if (bits.includes('touchpad_finger_1')) touch.f1 = [v[8], v[9]];
  if (bits.includes('touchpad_finger_2')) touch.f2 = [v[10], v[11]];
  const input: PadInput = {
    axes: { lx: v[1], ly: v[2], rx: v[3], ry: v[4] },
    triggers: { lt: v[5], rt: v[6] },
    buttons,
    ...(touch.f1 || touch.f2 ? { touch } : {}),
  };
  return { status: 'ok', input, bits, flags };
}

// ------------------------------------------------------------------------------------------------ status

/** What the status chip reads from a snapshot (no stick or button values), so a hook can skip renders on value changes. */
export type SnapshotSummary = { status: 'ok'; flags: SnapshotFlags } | { status: 'unsupported' } | { status: 'none' };

/** A short text that changes only when the SnapshotSummary does (a store selector compares it with ===). */
export function snapshotSummaryKey(value: unknown): string {
  const d = decodeSnapshot(value);
  if (d.status !== 'ok') return d.status;
  const f = d.flags;
  return `ok:${+f.assigned}${+f.injected}${+f.synthetic}${+f.noOpMode}`;
}

/** The SnapshotSummary for a snapshotSummaryKey. */
export function summaryFromKey(key: string): SnapshotSummary {
  if (!key.startsWith('ok:')) return { status: key === 'unsupported' ? 'unsupported' : 'none' };
  const bit = (i: number) => key.charAt(3 + i) === '1';
  return { status: 'ok', flags: { assigned: bit(0), injected: bit(1), synthetic: bit(2), noOpMode: bit(3) } };
}

export type RobotPadState =
  | 'notConnected'
  | 'notResponding'
  | 'noFeature'
  | 'waiting'
  | 'unsupported'
  | 'notAssigned'
  | 'injected'
  | 'noOpMode'
  | 'connected';

export interface RobotPadStatusIn {
  /** Connected to a robot, or a recording is being replayed. */
  live: boolean;
  /** Not live, and a connection is being tried (connecting or the reconnect loop). */
  connecting?: boolean;
  /** A recording is being replayed (no commands are sent; the replayed topics are decoded). */
  replay: boolean;
  /** hello.features.gamepadMonitor === true once hello arrived (so false on an older library too); undefined before hello. */
  feature: boolean | undefined;
  decoded: SnapshotSummary;
  /** ms since the monitor was (re)started without any snapshot arriving; 0 once one arrived. */
  waitedMs: number;
  /** Still connected, but the robot went silent (robot/silence.ts): the snapshot is the last one it sent. */
  silent?: boolean;
  /** Connected again, but the snapshot is still one from before. */
  old?: boolean;
  /** The SDK Gamepad.Type name from the type topic ('' when unknown). */
  type?: string;
  /** PlayStation family shown: the "not assigned" hint adds the PlayStation buttons. */
  playstation?: boolean;
}

export interface RobotPadStatus {
  state: RobotPadState;
  /** Chip text. */
  chip: string;
  /** One more sentence under the chip, when there is something to do. */
  hint?: string;
  tone: 'ok' | 'warn' | 'info' | 'muted';
}

/** The monitor waits this long for the first snapshot before saying the robot does not report gamepads. */
export const SNAPSHOT_WAIT_MS = 2000;

export function robotPadStatus(s: RobotPadStatusIn): RobotPadStatus {
  if (!s.live && s.connecting) {
    return { state: 'notConnected', chip: 'Connecting to the robot', hint: 'Its gamepads show as soon as it answers, or switch to This laptop.', tone: 'muted' };
  }
  if (!s.live) {
    return { state: 'notConnected', chip: 'Not connected to a robot', hint: 'Connect from the top bar, or switch to This laptop.', tone: 'muted' };
  }
  if (!s.replay && s.feature === false) {
    return {
      state: 'noFeature',
      chip: 'Robot does not report gamepads',
      hint: 'Update the Kinetic library in your TeamCode.',
      tone: 'warn',
    };
  }
  if (s.decoded.status === 'unsupported') {
    return {
      state: 'unsupported',
      chip: 'Gamepad data not supported',
      hint: 'Update Kinetic or the robot library so they match.',
      tone: 'warn',
    };
  }
  if (s.decoded.status === 'none') {
    return s.waitedMs >= SNAPSHOT_WAIT_MS && !s.replay
      ? { state: 'waiting', chip: 'Robot does not report gamepads', hint: 'No gamepad data yet. If this stays, update the Kinetic library in your project (Code & Deploy, Overview), then build and deploy.', tone: 'warn' }
      : { state: 'waiting', chip: 'Waiting for the robot', tone: 'info' };
  }
  if (s.silent) {
    return { state: 'notResponding', chip: 'The robot is not responding', hint: 'The sticks and buttons show the last input it sent.', tone: 'muted' };
  }
  if (s.old) return { state: 'waiting', chip: 'Waiting for the robot', tone: 'info' };
  const { flags } = s.decoded;
  if (flags.injected) return { state: 'injected', chip: 'Kinetic virtual gamepad is driving this slot', tone: 'info' };
  if (flags.noOpMode) {
    return { state: 'noOpMode', chip: 'Choose or INIT an OpMode on the Driver Station to read its gamepads', tone: 'info' };
  }
  if (!flags.assigned) {
    const ps = s.playstation ? ' (PlayStation: usually Options + Cross or Options + Circle.)' : '';
    return {
      state: 'notAssigned',
      chip: 'No controller assigned on the Driver Station',
      hint: `On the controller, press Start + A for gamepad 1 or Start + B for gamepad 2.${ps}`,
      tone: 'warn',
    };
  }
  const type = (s.type ?? '').trim();
  return { state: 'connected', chip: 'Connected through the Driver Station', hint: type ? `Type: ${type}` : undefined, tone: 'ok' };
}

/** The rules note shown under the source bar when the source is Robot (the rule number from MATCH_RULES). */
export const ROBOT_SOURCE_NOTE =
  'Reads gamepad1 and gamepad2 from the robot only while this page shows the Robot source. Use it for practice, test days, and the pit. ' +
  `Kinetic must not be used during matches (${MATCH_RULES.telemetry}); turn on competition mode before matches.`;
