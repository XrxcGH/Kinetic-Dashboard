// Virtual gamepad state helpers: neutral state, keyboard mapping, browser Gamepad API (physical controller) reader.
import type { GamepadCmd, GamepadState, OpModeStateMsg } from '@shared/protocol';
import { clamp } from '../../../lib/num';

export type GamepadSource = 'screen' | 'keyboard' | 'physical';

export type GamepadButton =
  | 'a' | 'b' | 'x' | 'y'
  | 'dpad_up' | 'dpad_down' | 'dpad_left' | 'dpad_right'
  | 'left_bumper' | 'right_bumper'
  | 'back' | 'start' | 'guide'
  | 'left_stick_button' | 'right_stick_button';

export const BUTTONS: GamepadButton[] = [
  'a', 'b', 'x', 'y', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'left_bumper', 'right_bumper',
  'back', 'start', 'guide', 'left_stick_button', 'right_stick_button',
];

/** Xbox names shown in the UI. */
export const BUTTON_LABEL: Record<GamepadButton, string> = {
  a: 'A',
  b: 'B',
  x: 'X',
  y: 'Y',
  dpad_up: 'D-pad up',
  dpad_down: 'D-pad down',
  dpad_left: 'D-pad left',
  dpad_right: 'D-pad right',
  left_bumper: 'LB',
  right_bumper: 'RB',
  back: 'Back',
  start: 'Start',
  guide: 'Guide',
  left_stick_button: 'Left stick button',
  right_stick_button: 'Right stick button',
};

/**
 * One frame for the robot.  What is held on the screen or the keyboard may be locked there, and is let go when the app
 * hears of a new OpMode state (GamepadPanel), so these frames say which state that was.  A controller's never do: it
 * drives with what a person holds.
 */
export function gamepadFrame(slot: 1 | 2, state: GamepadState, source: GamepadSource, op: OpModeStateMsg | null): GamepadCmd {
  const cmd: GamepadCmd = { t: 'gamepad', slot, enabled: true, state };
  return source === 'physical' || !op ? cmd : { ...cmd, stateTs: op.ts };
}

export function neutralGamepad(): GamepadState {
  return {
    left_stick_x: 0,
    left_stick_y: 0,
    right_stick_x: 0,
    right_stick_y: 0,
    left_trigger: 0,
    right_trigger: 0,
    a: false,
    b: false,
    x: false,
    y: false,
    dpad_up: false,
    dpad_down: false,
    dpad_left: false,
    dpad_right: false,
    left_bumper: false,
    right_bumper: false,
    back: false,
    start: false,
    guide: false,
    left_stick_button: false,
    right_stick_button: false,
  };
}

/** Rounds to 3 decimals so the wire stays small and equality checks are stable. */
export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Limits (x, y) to the unit circle, like a real stick. */
export function toCircle(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m > 1) return [x / m, y / m];
  return [x, y];
}

export function sameGamepad(a: GamepadState, b: GamepadState): boolean {
  for (const k in a) {
    if ((a as unknown as Record<string, unknown>)[k] !== (b as unknown as Record<string, unknown>)[k]) return false;
  }
  return true;
}

export function anyInput(s: GamepadState): boolean {
  if (s.left_stick_x || s.left_stick_y || s.right_stick_x || s.right_stick_y || s.left_trigger || s.right_trigger) return true;
  return BUTTONS.some((b) => s[b]);
}

// ------------------------------------------------------------------------------------------------ keyboard

/** KeyboardEvent.code values (layout independent: "KeyW" is the key where W sits on a US keyboard). */
export const KEYMAP = {
  leftStick: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
  rightStick: { up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' },
  triggers: { left_trigger: 'KeyZ', right_trigger: 'KeyC' },
  slow: ['ShiftLeft', 'ShiftRight'],
  buttons: {
    a: ['Digit1', 'Space'],
    b: ['Digit2'],
    x: ['Digit3'],
    y: ['Digit4'],
    dpad_up: ['ArrowUp'],
    dpad_down: ['ArrowDown'],
    dpad_left: ['ArrowLeft'],
    dpad_right: ['ArrowRight'],
    left_bumper: ['KeyQ'],
    right_bumper: ['KeyE'],
    back: ['KeyV'],
    start: ['KeyM'],
    guide: ['KeyG'],
    left_stick_button: ['KeyF'],
    right_stick_button: ['KeyU'],
  } as Record<GamepadButton, string[]>,
};

/** Every key code the keyboard source uses (those keys' default actions are blocked while it is active). */
export const MAPPED_KEYS: Set<string> = new Set([
  ...Object.values(KEYMAP.leftStick),
  ...Object.values(KEYMAP.rightStick),
  ...Object.values(KEYMAP.triggers),
  ...KEYMAP.slow,
  ...Object.values(KEYMAP.buttons).flat(),
]);

/** Rows for the on-screen help table: [keys, what they do]. */
export const KEYBOARD_HELP: Array<[string, string]> = [
  ['W A S D', 'Left stick'],
  ['I J K L', 'Right stick'],
  ['Arrow keys', 'D-pad'],
  ['1 / Space, 2, 3, 4', 'A, B, X, and Y'],
  ['Q, E', 'LB and RB'],
  ['Z, C', 'LT and RT (full press)'],
  ['F, U', 'Left and right stick buttons'],
  ['V, M, G', 'Back, Start, and Guide'],
  ['Shift (hold)', 'Half-speed sticks'],
  ['Esc', 'STOP the OpMode'],
];

export function keyboardState(keys: Set<string>): GamepadState {
  const s = neutralGamepad();
  const has = (c: string) => keys.has(c);
  const scale = KEYMAP.slow.some(has) ? 0.5 : 1;
  const axis = (neg: string, pos: string) => (has(pos) ? 1 : 0) - (has(neg) ? 1 : 0);
  const [lx, ly] = toCircle(axis(KEYMAP.leftStick.left, KEYMAP.leftStick.right), axis(KEYMAP.leftStick.up, KEYMAP.leftStick.down));
  const [rx, ry] = toCircle(axis(KEYMAP.rightStick.left, KEYMAP.rightStick.right), axis(KEYMAP.rightStick.up, KEYMAP.rightStick.down));
  s.left_stick_x = round3(lx * scale);
  s.left_stick_y = round3(ly * scale); // SDK: y DOWN positive, so W (up) = -1
  s.right_stick_x = round3(rx * scale);
  s.right_stick_y = round3(ry * scale);
  s.left_trigger = has(KEYMAP.triggers.left_trigger) ? 1 : 0;
  s.right_trigger = has(KEYMAP.triggers.right_trigger) ? 1 : 0;
  for (const b of BUTTONS) s[b] = KEYMAP.buttons[b].some(has);
  // Normalize -0 to 0.
  if (Object.is(s.left_stick_x, -0)) s.left_stick_x = 0;
  if (Object.is(s.left_stick_y, -0)) s.left_stick_y = 0;
  if (Object.is(s.right_stick_x, -0)) s.right_stick_x = 0;
  if (Object.is(s.right_stick_y, -0)) s.right_stick_y = 0;
  return s;
}

/** Whether a key that drives is down: any mapped key but Shift, which only slows the sticks. */
export const holdsDriveKey = (keys: Set<string>): boolean => [...keys].some((k) => !KEYMAP.slow.includes(k));

/**
 * Keeps `keys` (the mapped keys that are down) after a keydown or keyup of `code`.  `shift`: the event's shiftKey, which
 * also knows a Shift whose own keydown went elsewhere, so the sticks are never faster than what is held.
 */
export function trackKey(keys: Set<string>, code: string, down: boolean, shift: boolean): void {
  if (down) keys.add(code);
  else keys.delete(code);
  if (shift && !KEYMAP.slow.some((k) => keys.has(k))) keys.add(KEYMAP.slow[0]);
  if (!shift && !down && KEYMAP.slow.includes(code)) KEYMAP.slow.forEach((k) => keys.delete(k));
}

/** Human label for a KeyboardEvent.code. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }[code] ?? code;
  return code;
}

// ------------------------------------------------------------------------------------------------ physical controller

export interface PadInfo {
  index: number;
  id: string;
  standard: boolean;
}

export function gamepadApiAvailable(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
}

export function listPads(): PadInfo[] {
  if (!gamepadApiAvailable()) return [];
  const out: PadInfo[] = [];
  let pads: (Gamepad | null)[] = [];
  try {
    pads = Array.from(navigator.getGamepads());
  } catch {
    return [];
  }
  for (const p of pads) if (p && p.connected) out.push({ index: p.index, id: p.id, standard: p.mapping === 'standard' });
  return out;
}

export function samePadList(a: PadInfo[], b: PadInfo[]): boolean {
  return a.length === b.length && a.every((p, i) => p.index === b[i].index && p.id === b[i].id);
}

/** The robot lets go of the laptop gamepad after this long without a frame (GamepadInjector.java). */
export const GAMEPAD_TIMEOUT_MS = 500;
/** By the wall clock only a longer gap counts: it can be set while the app runs, but performance.now() can stand still in a sleep. */
const SLEEP_MS = 5000;

export interface FrameTime {
  /** performance.now() and Date.now() of a frame. */
  mono: number;
  wall: number;
}

/** How long (ms) nothing was sent before this frame, when that was so long that the robot let go; else null. */
export function sendPause(last: FrameTime | null, now: FrameTime): number | null {
  if (!last) return null;
  const mono = now.mono - last.mono;
  const wall = now.wall - last.wall;
  if (wall > SLEEP_MS && wall > mono) return wall;
  return mono > GAMEPAD_TIMEOUT_MS ? mono : null;
}

const DEADZONE = 0.06;
function dz(v: number): number {
  if (!Number.isFinite(v) || Math.abs(v) < DEADZONE) return 0;
  return round3(clamp(v, -1, 1));
}

/**
 * Reads one physical controller (W3C "standard" mapping = Xbox layout):
 * buttons 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 left stick button, 11 right stick button, 12-15 D-pad up/down/left/right, 16 Guide;
 * axes 0/1 left stick x/y, 2/3 right stick x/y (y down positive, same as the FTC SDK).
 */
export function readPad(index: number): GamepadState | null {
  if (!gamepadApiAvailable()) return null;
  let p: Gamepad | null | undefined;
  try {
    p = navigator.getGamepads()[index];
  } catch {
    return null;
  }
  if (!p || !p.connected) return null;
  const btn = (i: number) => !!p!.buttons[i]?.pressed;
  const val = (i: number) => {
    const b = p!.buttons[i];
    if (!b) return 0;
    const v = b.value || (b.pressed ? 1 : 0);
    return v < DEADZONE ? 0 : round3(clamp(v, 0, 1));
  };
  const s = neutralGamepad();
  s.left_stick_x = dz(p.axes[0] ?? 0);
  s.left_stick_y = dz(p.axes[1] ?? 0);
  s.right_stick_x = dz(p.axes[2] ?? 0);
  s.right_stick_y = dz(p.axes[3] ?? 0);
  s.a = btn(0);
  s.b = btn(1);
  s.x = btn(2);
  s.y = btn(3);
  s.left_bumper = btn(4);
  s.right_bumper = btn(5);
  s.left_trigger = val(6);
  s.right_trigger = val(7);
  s.back = btn(8);
  s.start = btn(9);
  s.left_stick_button = btn(10);
  s.right_stick_button = btn(11);
  s.dpad_up = btn(12);
  s.dpad_down = btn(13);
  s.dpad_left = btn(14);
  s.dpad_right = btn(15);
  s.guide = btn(16);
  return s;
}
