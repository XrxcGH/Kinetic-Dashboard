// Whether the laptop keyboard is driving the robot right now (the Drive Station's virtual gamepad, source "Keyboard",
// turned on).  Written only by pages/driver/gamepad/GamepadPanel.tsx; read by the title bar, which then ignores Alt
// alone, F10, the Alt+letter menu keys, and the 'window.key' menus action, so a key pressed while driving can never move
// the focus into the menus (TITLEBAR-SPEC section 10).
import { create } from 'zustand';

export const useDriving = create<{ keyboardDriving: boolean }>(() => ({ keyboardDriving: false }));

/** GamepadPanel only: true while the source is the keyboard and the virtual gamepad is on; false on unmount. */
export function setKeyboardDriving(on: boolean): void {
  if (useDriving.getState().keyboardDriving !== on) useDriving.setState({ keyboardDriving: on });
}

/** True while the keyboard is driving the robot.  For code outside React. */
export function isKeyboardDriving(): boolean {
  return useDriving.getState().keyboardDriving;
}
