// The gamepad monitor and controller labels.

// ---------------------------------------------------------------------------------------------------------------
// Gamepad monitor and controller labels (Controllers page; Kinetic.controls).
// ---------------------------------------------------------------------------------------------------------------

export const GAMEPAD_MONITOR_RENEW_MS = 2000;
export const GAMEPAD_MONITOR_LEASE_MS = 5000;
/** Topics of the gamepad monitor (roles 'gamepad' and 'gamepadType') and of Kinetic.controls (role 'controlMap'). */
export const GAMEPAD_TOPICS = {
  pad1: 'Kinetic/Gamepad1',
  pad2: 'Kinetic/Gamepad2',
  type1: 'Kinetic/Gamepad1/Type',
  type2: 'Kinetic/Gamepad2/Type',
  controlsPrefix: 'Kinetic/Controls/',
} as const;
/**
 * Gamepad snapshot, double[GAMEPAD_SNAPSHOT_LENGTH]: [0] layout version, [1..4] left_stick_x, left_stick_y,
 * right_stick_x, right_stick_y (SDK sign, rounded to 0.001), [5..6] left_trigger, right_trigger, [7] button bits
 * (GAMEPAD_BITS order), [8..11] touchpad finger 1 x, y and finger 2 x, y (0 when up), [12] flags (GAMEPAD_FLAGS).
 * A decoder that gets a different version or length shows the "unsupported" status.
 */
export const GAMEPAD_SNAPSHOT_VERSION = 1;
export const GAMEPAD_SNAPSHOT_LENGTH = 13;
/** Button bit order of the snapshot (bit 0 first); Java: GamepadSnapshot.BITS. */
export const GAMEPAD_BITS = [
  'a', 'b', 'x', 'y', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'left_bumper', 'right_bumper',
  'back', 'start', 'guide', 'left_stick_button', 'right_stick_button', 'touchpad', 'touchpad_finger_1', 'touchpad_finger_2',
] as const;
/** Snapshot flags: assigned (id != -1), injected by Kinetic, synthetic (id == -2), and no active OpMode. */
export const GAMEPAD_FLAGS = { assigned: 1, injected: 2, synthetic: 4, noOpMode: 8 } as const;

/** Every control id (canonical = the FTC SDK Gamepad field names). */
export const CONTROL_IDS = [
  'a', 'b', 'x', 'y',
  'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right',
  'left_bumper', 'right_bumper',
  'left_trigger', 'right_trigger',
  'back', 'start', 'guide',
  'left_stick_button', 'right_stick_button',
  'left_stick', 'right_stick',
  'left_stick_x', 'left_stick_y', 'right_stick_x', 'right_stick_y',
  'touchpad',
] as const;
export type ControlId = (typeof CONTROL_IDS)[number];
export type BindModeWire = 'press' | 'hold' | 'toggle' | 'axis' | 'other';
/** Value of a Kinetic/Controls/<name> topic (role controlMap). */
export interface ControlMapValue {
  v: 1;
  name: string;
  opMode?: string;
  bindings: {
    pad: 1 | 2;
    control: string;
    with?: string[];
    action: string;
    mode: BindModeWire;
    initOnly?: boolean;
    note?: string;
  }[];
}
