// The mode chip of a dashboard tab (TabBar): the short word after the name of a tab that opens by itself when the
// robot's OpMode changes.  The chip is left out when it would only repeat the tab's name ("Auto  Auto"), so the default
// tabs (Setup, Autonomous, TeleOp, and Testing) read once; a followed tab with another name keeps its word.  The
// tab's spoken label, its tooltip, and its menu still say which mode it follows.
//
// Pure (no React, no store, no DOM), so tests/tabChip.test.mjs runs it in node: keep the imports type-only, with the
// .ts suffix.
import type { TabMode } from './types.ts';

/** Short tag shown inside a tab that follows the robot. */
export const MODE_TAG: Record<TabMode, string> = { none: '', auto: 'Auto', teleop: 'TeleOp', testing: 'Test', disabled: 'Setup' };

/** The names that already say a tab's mode: its tag and the mode's full name. */
const MODE_NAMES: Record<TabMode, readonly string[]> = {
  none: [],
  auto: ['Auto', 'Autonomous'],
  teleop: ['TeleOp'],
  testing: ['Test', 'Testing'],
  disabled: ['Setup'],
};

/** A name as compared: lower case, letters and digits only ("Tele-Op" and "teleop" are the same). */
const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** true when the tab's name is its mode's tag or the mode's full name, in any case or spacing. */
export function modeRepeatsName(name: string, mode: TabMode): boolean {
  const n = plain(name);
  return n !== '' && MODE_NAMES[mode].some((w) => plain(w) === n);
}

/** true when a tab shows its mode chip: it follows a mode, and its name does not already say it. */
export function showModeChip(name: string, mode: TabMode): boolean {
  return mode !== 'none' && !modeRepeatsName(name, mode);
}
