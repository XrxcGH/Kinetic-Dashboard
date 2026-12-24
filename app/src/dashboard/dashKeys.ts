// The Dashboard's keyboard shortcuts as data: the list the shortcut dialog and Settings > Shortcuts show (SHORTCUTS,
// written the Windows way and shown in the macOS form on a Mac by shortcutLabel), and which modifier shortcut a key
// press is (dashModAction, used by useDashShortcuts.ts).  The modifier is Ctrl on Windows and Command on macOS
// (isModKey in lib/platform.ts).  Pure (no DOM, no React, no stores), so node tests load it with the platform injected.
import { IS_MAC, isModKey } from '../lib/platform.ts';

/**
 * One row of the shortcut list: the keys (' / ' separates alternatives, ', then ' keys pressed one after the other) and
 * what they do.  `plain`: a mouse action, shown as text and not as a key.
 */
export interface ShortcutRow {
  keys: string;
  what: string;
  plain?: boolean;
}

/** The keys of a row, each with the word before it ("or" or "then"; none before the first). */
export function keyParts(keys: string): Array<{ word?: string; key: string }> {
  const parts = keys.split(/( \/ |, then )/);
  return parts.filter((_, i) => i % 2 === 0).map((key, i) => (i === 0 ? { key } : { word: parts[i * 2 - 1] === ' / ' ? 'or' : 'then', key }));
}

export const SHORTCUTS: ShortcutRow[] = [
  { keys: 'Esc', what: 'Stop the running OpMode (on every page), and clear the selection' },
  { keys: 'L / E', what: 'Lock or unlock the layout (a locked layout cannot be moved, resized, or changed by accident)' },
  { keys: 'A', what: 'Open the Widgets tab of the side panel to add a widget' },
  { keys: 'T', what: 'Show or hide the Topics tab of the side panel' },
  { keys: '1 … 9', what: 'Switch to dashboard tab 1 to 9' },
  { keys: 'Ctrl+Z', what: 'Undo the last layout change' },
  { keys: 'Ctrl+Y / Ctrl+Shift+Z', what: 'Redo the last undone layout change' },
  { keys: 'Ctrl+N', what: 'Start a new, blank layout' },
  { keys: 'Ctrl+S', what: 'Save the layout now (it also saves by itself)' },
  { keys: 'Ctrl+Shift+S', what: 'Save a copy of the layout as a JSON file' },
  { keys: 'Ctrl+O', what: 'Open a layout JSON file from this laptop' },
  { keys: 'Ctrl+D', what: 'Download the layout stored on the robot' },
  { keys: 'Ctrl+C', what: 'Copy the selected widgets' },
  { keys: 'Ctrl+V', what: 'Paste widgets (on any tab)' },
  { keys: 'Ctrl+A', what: 'Select every widget on the tab' },
  { keys: 'Click a title bar', plain: true, what: 'Select a widget; Shift+click adds to the selection; drag the title bar to move it' },
  { keys: 'Double-click a title', plain: true, what: 'Rename a widget or a tab (F2 on the focused one)' },
  { keys: 'Delete', what: 'Remove the selected widgets' },
  { keys: 'Tab, then Space', what: 'Move the keyboard focus to a widget, then select it' },
  { keys: 'Arrow keys', what: 'Move the selected, focused widget by one cell; Shift+arrow resizes it' },
  { keys: 'Enter', what: 'Open the settings of the focused widget' },
  { keys: 'Alt+←', what: 'Move the focused tab left' },
  { keys: 'Alt+→', what: 'Move the focused tab right' },
  { keys: '?', what: 'Show this list' },
  { keys: 'Alt+drop', plain: true, what: 'Drop a topic with the best-fitting widget (no menu)' },
];

/** The Dashboard's modifier shortcuts (the Ctrl rows of SHORTCUTS). */
export type DashModAction = 'undo' | 'redo' | 'newLayout' | 'saveCopy' | 'save' | 'open' | 'loadRobot' | 'copy' | 'paste' | 'selectAll';

/** The parts of a KeyboardEvent dashModAction reads. */
export interface DashKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
}

/**
 * Which modifier shortcut a key press is, or null: the shortcut modifier (Ctrl on Windows, Command on macOS) with
 * Z (undo), Y or Shift+Z (redo), N (new layout), Shift+S (save a copy), S (save), O (open), D (download from the
 * robot), C (copy), V (paste), or A (select all).  The page still decides whether it applies (a selection to copy, an unlocked layout).
 * Windows: Ctrl, with or without Alt, as before (the Windows key, which Windows keeps for its own shortcuts, no longer
 * counts).  macOS: Command; Control alone is never a shortcut there, so Control+A, Control+E, and the other text keys
 * keep their macOS meaning.
 */
export function dashModAction(e: DashKey, mac: boolean = IS_MAC): DashModAction | null {
  if (!isModKey(e, mac)) return null;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) return 'undo';
  if (k === 'y' || k === 'z') return 'redo';
  if (k === 'n' && !e.shiftKey) return 'newLayout';
  if (k === 's') return e.shiftKey ? 'saveCopy' : 'save';
  if (k === 'o') return 'open';
  if (k === 'd') return 'loadRobot';
  if (k === 'c') return 'copy';
  if (k === 'v') return 'paste';
  if (k === 'a') return 'selectAll';
  return null;
}
