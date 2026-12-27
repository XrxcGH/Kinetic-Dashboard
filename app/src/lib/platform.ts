// The operating system as the renderer sees it, and the keys and words that differ on macOS: Command instead of
// Control for shortcuts (isModKey, isModOnly, shortcutLabel), and Trash and Finder instead of the Recycle Bin and File
// Explorer (osWord).  Windows (and Linux) keep the Windows forms unchanged.  Pure functions with no imports; each helper
// takes the platform as an optional last argument (default: this computer), so node tests can check both.

/** The parts of `navigator` detectMac reads. */
export interface NavigatorLike {
  platform?: string;
  userAgent?: string;
  userAgentData?: { platform?: string } | null;
}

/** True on macOS: navigator.userAgentData.platform ("macOS") or navigator.platform ("MacIntel", also on Apple Silicon). */
export function detectMac(nav: NavigatorLike | null | undefined): boolean {
  if (!nav) return false;
  const p = nav.userAgentData?.platform || nav.platform || '';
  if (p) return /^mac/i.test(p);
  return /Macintosh|Mac OS X/.test(nav.userAgent ?? '');
}

/** This computer runs macOS (the desktop app or a browser on a Mac). */
export const IS_MAC = detectMac(typeof navigator === 'undefined' ? null : (navigator as unknown as NavigatorLike));

/** The name of an operating system for people: "Windows" for win32 (Electron) or Win32 (a browser). */
export function platformName(id: string | undefined = typeof navigator === 'undefined' ? '' : navigator.platform): string {
  if (/^win/i.test(id)) return 'Windows';
  if (/^(mac|darwin)/i.test(id)) return 'macOS';
  if (/^linux/i.test(id)) return 'Linux';
  return id;
}

/** The modifier fields of a KeyboardEvent or MouseEvent. */
export interface ModKeyEvent {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
}

/** The shortcut modifier is down: Command on macOS, Control elsewhere. */
export function isModKey(e: ModKeyEvent, mac: boolean = IS_MAC): boolean {
  return mac ? !!e.metaKey : !!e.ctrlKey;
}

/**
 * The shortcut modifier is the only one of Control, Command, and Alt (Option) that is down; Shift may be down too.
 * Windows: Ctrl without Alt or the Windows key (the rule Kinetic always used).  macOS: Command without Control or Option.
 */
export function isModOnly(e: ModKeyEvent, mac: boolean = IS_MAC): boolean {
  return mac ? !!e.metaKey && !e.ctrlKey && !e.altKey : !!e.ctrlKey && !e.metaKey && !e.altKey;
}

/** The shortcut modifier on its own, as Kinetic shows it: "⌘" on macOS, "Ctrl" elsewhere. */
export function modLabel(mac: boolean = IS_MAC): string {
  return mac ? '⌘' : 'Ctrl';
}

/**
 * The Redo key a label names, written the Windows way: "Ctrl+Y" on Windows, "Ctrl+Shift+Z" on macOS (shown as ⇧⌘Z,
 * the Redo key of every Mac app).  Kinetic's Redo handlers accept both on both systems.
 */
export function redoKeys(mac: boolean = IS_MAC): string {
  return mac ? 'Ctrl+Shift+Z' : 'Ctrl+Y';
}

/** A key combination written the Windows way: modifiers joined with "+", then one key ("Ctrl+Shift+S", "Ctrl+,"). */
const COMBO = /\b((?:(?:Ctrl|Alt|Shift)\+)+)([A-Za-z0-9]+|[^\sA-Za-z0-9])/g;
/** The macOS modifier symbols, in Apple's order (Option, Shift, Command). */
const MAC_MODS: [string, string][] = [
  ['Alt', '⌥'],
  ['Shift', '⇧'],
  ['Ctrl', '⌘'],
];

/**
 * A shortcut label or a text that names shortcuts, for this platform.  Kinetic writes shortcuts the Windows way
 * ("Ctrl+Z", "Ctrl+Shift+S", "Ctrl+Y / Ctrl+Shift+Z", "Ctrl+Z undoes it."); on Windows the text comes back unchanged.
 * On macOS every combination that uses Ctrl becomes the Mac form, with Command for Ctrl and the symbols in Apple's
 * order ("⌘Z", "⇧⌘S", "⌘,"), and Alt becomes Option ("⌥↑", or "Option+arrow keys" before a word).  Other
 * combinations ("Shift+F10", the Windows-only "Alt+F4") and the rest of the text stay.
 */
export function shortcutLabel(text: string, mac: boolean = IS_MAC): string {
  if (!mac || !text) return text;
  return text.replace(COMBO, (whole: string, mods: string, key: string) => {
    const held = mods.split('+').filter(Boolean);
    if (!held.includes('Ctrl')) {
      // Option combinations: symbols for one key ("Alt+↑" -> "⌥↑"), the word for longer ones ("Alt+arrow keys" ->
      // "Option+arrow keys").  Alt+F4 is a Windows-only key and stays.
      if (!held.includes('Alt') || /^F4$/i.test(key)) return whole;
      if (key.length > 1) return whole.replace(/\bAlt\b/, 'Option');
    }
    return MAC_MODS.filter(([m]) => held.includes(m))
      .map(([, glyph]) => glyph)
      .join('') + key;
  });
}

/**
 * An aria-keyshortcuts value for a shortcut written the Windows way: "Ctrl+Shift+S" becomes "Control+Shift+S" on
 * Windows and "Meta+Shift+S" on macOS (Command is "Meta" there).  " / " alternatives become a space-separated list.
 */
export function ariaShortcut(keys: string, mac: boolean = IS_MAC): string {
  return keys
    .split(/\s*\/\s*/)
    .filter(Boolean)
    .map((k) => k.replace(/\bCtrl\b/g, mac ? 'Meta' : 'Control'))
    .join(' ');
}

/** System places Kinetic names in its text. */
export type OsWord = 'trash' | 'fileManager';

/** "Recycle Bin" / "Trash", and "File Explorer" / "Finder" (Windows / macOS). */
export function osWord(word: OsWord, mac: boolean = IS_MAC): string {
  if (word === 'trash') return mac ? 'Trash' : 'Recycle Bin';
  return mac ? 'Finder' : 'File Explorer';
}

/** The command that shows a file in the system's file manager: "Show in folder" / "Show in Finder" (Windows / macOS). */
export function showInFolderLabel(mac: boolean = IS_MAC): string {
  return mac ? 'Show in Finder' : 'Show in folder';
}
