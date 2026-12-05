// The Code Editor's keyboard shortcuts as data: the labels the workbench shows (written the Windows way, so
// shortcutLabel turns them into the macOS form on a Mac), and which workbench command a key press is (editorKeyAction).
// Pure (no DOM, no React, no stores), so node tests load it with the platform injected.
//
// Windows keeps the keys it always had.  On a Mac, Command replaces Ctrl, and the keys that would clash with macOS or
// with a Mac habit follow VS Code on the Mac:
//   - Replace is Command+Option+F (Command+H hides the app).
//   - Go to a line is Control+G (Command+G finds the next match in every Mac app; Command+Shift+G the previous one).
//   - Show or hide the Output is Control+` (Command+` switches between the app's windows).
//   - Tab focus mode is Shift+Option+M, CodeMirror's Mac key (Command+M minimizes the window).
//   - Check is Command+B as well as Command+F9 (a Mac keyboard sends media keys for F1 to F12 unless Fn is held).
//   - Go to the definition is F12 or Command+click (Control+click opens the context menu on a Mac).
//   - Delete in the Explorer is also Command+Backspace (the Finder's Move to Trash), and Backspace closes a tab
//     (a Mac keyboard's Delete key is Backspace; Fn+Delete is the forward Delete).
// Command+W closes the tab, as in VS Code: Kinetic's macOS menu has no Close Window item that it would clash with.
import { IS_MAC, isModKey, isModOnly } from '../../lib/platform.ts';

/** The shortcut labels of the Code Editor, for this platform.  Pass each one through shortcutLabel to show it. */
export interface EditorKeys {
  goToFile: string;
  save: string;
  saveAll: string;
  closeTab: string;
  explorer: string;
  search: string;
  outline: string;
  problems: string;
  check: string;
  build: string;
  output: string;
  find: string;
  replace: string;
  goToLine: string;
  definition: string;
  comment: string;
  tabFocus: string;
  /** Delete in the Explorer's menu. */
  deleteFile: string;
}

/**
 * The labels.  Most are written the Windows way ("Ctrl+Shift+B"), which shortcutLabel shows as "⇧⌘B" on a Mac.  The
 * Mac keys that use the Control key itself are written in the Mac form already ("⌃G"), so shortcutLabel leaves them.
 */
export function editorKeys(mac: boolean = IS_MAC): EditorKeys {
  return {
    goToFile: 'Ctrl+P',
    save: 'Ctrl+S',
    saveAll: 'Ctrl+Alt+S',
    closeTab: 'Ctrl+W',
    explorer: 'Ctrl+Shift+E',
    search: 'Ctrl+Shift+F',
    outline: 'Ctrl+Shift+O',
    problems: 'Ctrl+Shift+M',
    check: mac ? 'Ctrl+B or Ctrl+F9' : 'Ctrl+F9',
    build: 'Ctrl+Shift+B',
    output: mac ? '⌃`' : 'Ctrl+`',
    find: 'Ctrl+F',
    replace: mac ? 'Ctrl+Alt+F' : 'Ctrl+H',
    goToLine: mac ? '⌃G' : 'Ctrl+G',
    definition: mac ? 'F12 or ⌘-click' : 'F12 or Ctrl+click',
    comment: 'Ctrl+/',
    tabFocus: mac ? 'Shift+Alt+M' : 'Ctrl+M',
    deleteFile: mac ? '⌘⌫' : 'Del',
  };
}

/** A command of the workbench's window key handler. */
export type EditorKeyAction =
  | 'quickOpen'
  | 'save'
  | 'saveAll'
  | 'closeTab'
  | 'explorer'
  | 'search'
  | 'outline'
  | 'problems'
  | 'build'
  | 'check'
  | 'output';

/** The fields of a KeyboardEvent editorKeyAction reads. */
export interface EditorKeyEvent {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * The letter key of a press.  On a Mac, Option changes the character (Option+S types "ß"), so with Option down the
 * physical key (code "KeyS") counts when the character is not a plain letter.
 */
function letter(e: EditorKeyEvent, mac: boolean): string {
  const k = e.key.toLowerCase();
  if (mac && e.altKey && !/^[a-z]$/.test(k) && e.code && /^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  return k;
}

/**
 * The workbench command a key press is, or null.  Windows: Ctrl (without Alt or the Windows key) as it always was, and
 * Ctrl+Alt+S for Save all.  macOS: Command (without Control or Option), Command+Option+S for Save all, Control+` for
 * the Output, and Command+B as a second Check key.  CodeMirror's own keys (Find, Go to a line, Replace, Comment, and
 * Tab focus mode) are bound in CodeView, not here.
 */
export function editorKeyAction(e: EditorKeyEvent, mac: boolean = IS_MAC): EditorKeyAction | null {
  const k = letter(e, mac);
  // Show or hide the Output: Ctrl+` on Windows, Control+` on a Mac (Command+` switches windows there).
  if (mac ? e.key === '`' || e.code === 'Backquote' : e.key === '`') {
    if (mac ? e.ctrlKey && !e.metaKey && !e.altKey : isModOnly(e, false)) return 'output';
  }
  // Save all: Ctrl+Alt+S / Command+Option+S.
  if (isModKey(e, mac) && e.altKey && !(mac && e.ctrlKey) && k === 's') return 'saveAll';
  if (!isModOnly(e, mac)) return null;
  if (!e.shiftKey) {
    if (k === 'p') return 'quickOpen';
    if (k === 's') return 'save';
    if (k === 'w') return 'closeTab';
    if (mac && k === 'b') return 'check';
  } else {
    if (k === 'e') return 'explorer';
    if (k === 'f') return 'search';
    if (k === 'o') return 'outline';
    if (k === 'm') return 'problems';
    if (k === 'b') return 'build';
  }
  if (e.key === 'F9') return 'check';
  return null;
}
