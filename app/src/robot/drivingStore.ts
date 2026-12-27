// Whether the laptop keyboard is driving the robot right now (OpMode Control's virtual gamepad, source "Keyboard",
// turned on).  Written only by pages/driver/gamepad/GamepadPanel.tsx; read by the title bar, which then ignores Alt
// alone, F10, the Alt+letter menu keys, and the 'window.key' menus action, so a key pressed while driving can never move
// the focus into the menus.
//
// padSlot: the gamepad the laptop drives as while the virtual gamepad is on, from any source (GamepadPanel.tsx too).
// robotEvents.ts reads it: the robot's "paused" message is no news once Kinetic turned the gamepad off by itself.
import { create } from 'zustand';
import type { LogMsg } from '@shared/protocol';

export const useDriving = create<{ keyboardDriving: boolean; padSlot: 1 | 2 | null }>(() => ({ keyboardDriving: false, padSlot: null }));

/** GamepadPanel only: true while the source is the keyboard and the virtual gamepad is on; false on unmount. */
export function setKeyboardDriving(on: boolean): void {
  if (useDriving.getState().keyboardDriving !== on) useDriving.setState({ keyboardDriving: on });
}

/** True while the keyboard is driving the robot.  For code outside React. */
export function isKeyboardDriving(): boolean {
  return useDriving.getState().keyboardDriving;
}

/** GamepadPanel only: the slot while the virtual gamepad is on, else null. */
export function setPadSlot(slot: 1 | 2 | null): void {
  if (useDriving.getState().padSlot !== slot) useDriving.setState({ padSlot: slot });
}

let letGo: (() => void) | null = null;
/** GamepadPanel only: how to let go of what is held on the laptop gamepad, or null on unmount. */
export function setPadLetGo(fn: (() => void) | null): void {
  letGo = fn;
}
/** Before Kinetic sends INIT or START: what was held or locked before does not drive the new OpMode, not even its first loop. */
export function padLetGo(): void {
  letGo?.();
}

/**
 * Why the robot (library 1.9.25 and later) ignores this laptop's gamepad, from the notification that only this laptop
 * gets: the texts of GamepadInjector.java.  `paused`: until it is at rest once.  `refused`: another laptop drives the
 * slot, until this one is turned off and on.
 */
export function padNotice(m: LogMsg): { slot: number; why: 'paused' | 'refused' } | null {
  if (m.src !== 'notify') return null;
  const paused = /^Virtual gamepad ([12]) is paused after a gap/.exec(m.msg);
  if (paused) return { slot: Number(paused[1]), why: 'paused' };
  const refused = /^Another laptop or Kinetic window is driving gamepad ([12])\./.exec(m.msg);
  return refused ? { slot: Number(refused[1]), why: 'refused' } : null;
}
