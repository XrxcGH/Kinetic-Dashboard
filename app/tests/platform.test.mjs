// Unit tests for src/lib/platform.ts (macOS detection, the shortcut modifier, shortcut labels, aria-keyshortcuts, and
// the system words) with the platform injected, so they give the same result on every computer.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ariaShortcut, detectMac, isModKey, isModOnly, modLabel, osWord, shortcutLabel } from '../src/lib/platform.ts';

const MAC = true;
const WIN = false;
const key = (mods = {}) => ({ ctrlKey: false, metaKey: false, altKey: false, ...mods });

test('detectMac: userAgentData, navigator.platform (Intel and Apple Silicon both say MacIntel), then the user agent', () => {
  assert.equal(detectMac({ userAgentData: { platform: 'macOS' } }), true);
  assert.equal(detectMac({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' }), false);
  assert.equal(detectMac({ platform: 'MacIntel' }), true);
  assert.equal(detectMac({ platform: 'Win32' }), false);
  assert.equal(detectMac({ platform: 'Linux x86_64' }), false);
  assert.equal(detectMac({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Kinetic/1.6.0 Electron/33' }), true);
  assert.equal(detectMac({ platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false);
  assert.equal(detectMac(null), false);
  assert.equal(detectMac(undefined), false);
});

test('isModKey: Command on macOS, Control on Windows', () => {
  assert.equal(isModKey(key({ metaKey: true }), MAC), true);
  assert.equal(isModKey(key({ ctrlKey: true }), MAC), false);
  assert.equal(isModKey(key({ ctrlKey: true }), WIN), true);
  assert.equal(isModKey(key({ metaKey: true }), WIN), false);
  assert.equal(isModKey(key(), WIN), false);
});

test('isModOnly: the modifier without the other two (Shift allowed); Windows keeps its old Ctrl rule', () => {
  // Windows: e.ctrlKey && !e.altKey && !e.metaKey, as TitleBar.tsx always checked.
  assert.equal(isModOnly(key({ ctrlKey: true }), WIN), true);
  assert.equal(isModOnly({ ...key({ ctrlKey: true }), shiftKey: true }, WIN), true);
  assert.equal(isModOnly(key({ ctrlKey: true, altKey: true }), WIN), false);
  assert.equal(isModOnly(key({ ctrlKey: true, metaKey: true }), WIN), false);
  assert.equal(isModOnly(key({ metaKey: true }), WIN), false);
  // macOS: Command without Control or Option.
  assert.equal(isModOnly(key({ metaKey: true }), MAC), true);
  assert.equal(isModOnly(key({ metaKey: true, ctrlKey: true }), MAC), false);
  assert.equal(isModOnly(key({ metaKey: true, altKey: true }), MAC), false);
  assert.equal(isModOnly(key({ ctrlKey: true }), MAC), false);
});

test('modLabel: the modifier alone', () => {
  assert.equal(modLabel(MAC), '⌘');
  assert.equal(modLabel(WIN), 'Ctrl');
});

test('shortcutLabel: unchanged on Windows', () => {
  for (const s of ['Ctrl+Z', 'Ctrl+Shift+S', 'Ctrl+,', 'Alt+F4', 'F11', 'Ctrl+Y / Ctrl+Shift+Z', 'Ctrl+Z undoes it.', '']) {
    assert.equal(shortcutLabel(s, WIN), s);
  }
});

test('shortcutLabel: the macOS form for combinations with Ctrl, in Apple order', () => {
  assert.equal(shortcutLabel('Ctrl+Z', MAC), '⌘Z');
  assert.equal(shortcutLabel('Ctrl+Shift+S', MAC), '⇧⌘S');
  assert.equal(shortcutLabel('Shift+Ctrl+S', MAC), '⇧⌘S');
  assert.equal(shortcutLabel('Ctrl+Alt+Shift+K', MAC), '⌥⇧⌘K');
  assert.equal(shortcutLabel('Ctrl+,', MAC), '⌘,');
  assert.equal(shortcutLabel('Ctrl+=', MAC), '⌘=');
  assert.equal(shortcutLabel('Ctrl+-', MAC), '⌘-');
  assert.equal(shortcutLabel('Ctrl+0', MAC), '⌘0');
  assert.equal(shortcutLabel('Ctrl+Y / Ctrl+Shift+Z', MAC), '⌘Y / ⇧⌘Z');
});

test('shortcutLabel: text around the shortcuts, and combinations without Ctrl, stay', () => {
  assert.equal(shortcutLabel('Ctrl+Z undoes it.', MAC), '⌘Z undoes it.');
  assert.equal(shortcutLabel('Copy the selected widgets (Ctrl+C)', MAC), 'Copy the selected widgets (⌘C)');
  assert.equal(shortcutLabel('Settings (Ctrl+,)', MAC), 'Settings (⌘,)');
  assert.equal(shortcutLabel('Press Ctrl+V on any tab to paste.', MAC), 'Press ⌘V on any tab to paste.');
  assert.equal(shortcutLabel('Shift+F10', MAC), 'Shift+F10');
  assert.equal(shortcutLabel('Alt+F4', MAC), 'Alt+F4');
  assert.equal(shortcutLabel('Alt+↑', MAC), '⌥↑');
  assert.equal(shortcutLabel('Alt+Shift+K', MAC), '⌥⇧K');
  assert.equal(shortcutLabel('Drag to move (or Alt+arrow keys)', MAC), 'Drag to move (or Option+arrow keys)');
  assert.equal(shortcutLabel('Drag to move (or Alt+arrow keys)', WIN), 'Drag to move (or Alt+arrow keys)');
  assert.equal(shortcutLabel('F1', MAC), 'F1');
  assert.equal(shortcutLabel('⌃⌘F', MAC), '⌃⌘F');
  assert.equal(shortcutLabel('', MAC), '');
});

test('ariaShortcut: Control on Windows, Meta on macOS; alternatives become a list', () => {
  assert.equal(ariaShortcut('Ctrl+Shift+S', WIN), 'Control+Shift+S');
  assert.equal(ariaShortcut('Ctrl+Shift+S', MAC), 'Meta+Shift+S');
  assert.equal(ariaShortcut('Ctrl+Y / Ctrl+Shift+Z', WIN), 'Control+Y Control+Shift+Z');
  assert.equal(ariaShortcut('F1', MAC), 'F1');
});

test('osWord: Recycle Bin and File Explorer on Windows, Trash and Finder on macOS', () => {
  assert.equal(osWord('trash', WIN), 'Recycle Bin');
  assert.equal(osWord('trash', MAC), 'Trash');
  assert.equal(osWord('fileManager', WIN), 'File Explorer');
  assert.equal(osWord('fileManager', MAC), 'Finder');
});
