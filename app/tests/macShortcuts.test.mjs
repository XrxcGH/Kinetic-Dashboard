// The macOS side of Kinetic's shortcuts and canvas fonts, with the platform injected so every computer gives the same
// result: the Dashboard's shortcut list in both forms (dashboard/dashKeys.ts SHORTCUTS through shortcutLabel), which key
// presses are Dashboard modifier shortcuts (dashModAction: Ctrl on Windows, Command on macOS), the Redo label
// (redoKeys), and the canvas font stacks (brand fonts first, then the Windows faces, then the macOS ones).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { SHORTCUTS, dashModAction } from '../src/dashboard/dashKeys.ts';
import { ariaShortcut, redoKeys, shortcutLabel } from '../src/lib/platform.ts';
import { SHEET_FONT_STACK as CONTROLLER_STACK } from '../src/controllers/sheetLayout.ts';

const MAC = true;
const WIN = false;
const press = (key, mods = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
const label = (keys, mac) =>
  keys
    .split(' / ')
    .map((k) => shortcutLabel(k, mac))
    .join(' / ');

test('Dashboard shortcut list: unchanged on Windows', () => {
  for (const row of SHORTCUTS) assert.equal(label(row.keys, WIN), row.keys);
});

test('Dashboard shortcut list: no Ctrl on a Mac, and every Ctrl row shows Command', () => {
  for (const row of SHORTCUTS) {
    const mac = label(row.keys, MAC);
    assert.doesNotMatch(mac, /\bCtrl\b/, `${row.keys} has no Ctrl on a Mac`);
    if (row.keys.includes('Ctrl')) assert.match(mac, /⌘/, `${row.keys} shows ⌘ on a Mac`);
  }
  const byWhat = (what) => label(SHORTCUTS.find((r) => r.what.startsWith(what)).keys, MAC);
  assert.equal(byWhat('Undo'), '⌘Z');
  assert.equal(byWhat('Redo'), '⌘Y / ⇧⌘Z');
  assert.equal(byWhat('Save a copy'), '⇧⌘S');
  assert.equal(byWhat('Download the layout'), '⌘D');
  assert.equal(byWhat('Start a new'), '⌘N');
});

test('Dashboard shortcut list: every modifier row is a key dashModAction knows, on both systems', () => {
  const mod = { [WIN]: { ctrlKey: true }, [MAC]: { metaKey: true } };
  for (const mac of [WIN, MAC]) {
    for (const row of SHORTCUTS.filter((r) => r.keys.includes('Ctrl'))) {
      for (const combo of row.keys.split(' / ')) {
        const parts = combo.split('+');
        const key = parts[parts.length - 1];
        const e = press(key.toLowerCase(), { ...mod[mac], shiftKey: parts.includes('Shift') });
        assert.ok(dashModAction(e, mac), `${combo} works on ${mac ? 'macOS' : 'Windows'}`);
      }
    }
  }
});

test('dashModAction: Ctrl on Windows, Command on macOS', () => {
  assert.equal(dashModAction(press('z', { ctrlKey: true }), WIN), 'undo');
  assert.equal(dashModAction(press('z', { metaKey: true }), MAC), 'undo');
  assert.equal(dashModAction(press('z', { metaKey: true }), WIN), null, 'the Windows key is not the modifier');
  assert.equal(dashModAction(press('z', { ctrlKey: true }), MAC), null, 'Control alone is not a shortcut on a Mac');
  assert.equal(dashModAction(press('a', { ctrlKey: true }), MAC), null, 'Control+A keeps its macOS meaning');
  assert.equal(dashModAction(press('z'), WIN), null);
  assert.equal(dashModAction(press('z'), MAC), null);
});

test('dashModAction: each key, with Shift where it matters', () => {
  for (const [mac, mods] of [
    [WIN, { ctrlKey: true }],
    [MAC, { metaKey: true }],
  ]) {
    const a = (key, extra = {}) => dashModAction(press(key, { ...mods, ...extra }), mac);
    assert.equal(a('z'), 'undo');
    assert.equal(a('Z', { shiftKey: true }), 'redo');
    assert.equal(a('y'), 'redo');
    assert.equal(a('s'), 'save');
    assert.equal(a('S', { shiftKey: true }), 'saveCopy');
    assert.equal(a('o'), 'open');
    assert.equal(a('n'), 'newLayout');
    assert.equal(a('N', { shiftKey: true }), null, 'Shift+N is not New layout');
    assert.equal(a('d'), 'loadRobot');
    assert.equal(a('c'), 'copy');
    assert.equal(a('v'), 'paste');
    assert.equal(a('a'), 'selectAll');
    assert.equal(a('1'), null, 'digits are the tab keys, handled by the page');
    assert.equal(a('h'), null, 'Command+H hides the app on a Mac; the Dashboard never takes it');
    assert.equal(a('q'), null);
    assert.equal(a('w'), null);
    assert.equal(a('m'), null);
  }
});

test('dashModAction: Windows keeps its old rule (Ctrl, with or without Alt)', () => {
  // useDashShortcuts.ts never looked at Alt for these keys (it read `e.ctrlKey || e.metaKey`; the Windows key, which
  // Windows keeps for its own shortcuts, is no longer read).
  assert.equal(dashModAction(press('z', { ctrlKey: true, altKey: true }), WIN), 'undo');
});

test('redoKeys: Ctrl+Y on Windows, Shift+Command+Z on a Mac', () => {
  assert.equal(redoKeys(WIN), 'Ctrl+Y');
  assert.equal(shortcutLabel(redoKeys(WIN), WIN), 'Ctrl+Y');
  assert.equal(ariaShortcut(redoKeys(WIN), WIN), 'Control+Y');
  assert.equal(shortcutLabel(redoKeys(MAC), MAC), '⇧⌘Z');
  assert.equal(ariaShortcut(redoKeys(MAC), MAC), 'Meta+Shift+Z');
  assert.equal(shortcutLabel(`Redo (${redoKeys(MAC)})`, MAC), 'Redo (⇧⌘Z)');
});

test('shortcutLabel rewrites shortcuts inside sample toast sentences (Windows unchanged, Mac uses ⌘)', () => {
  const texts = [
    'Robot layout downloaded. Ctrl+Z undoes it.',
    'Layout uploaded to the robot. Other laptops can download it with Ctrl+D.',
    'Copied 2 widgets. Press Ctrl+V on any tab to paste.',
    'The widget clipboard is empty. Select widgets and press Ctrl+C first.',
    'Choose a .json file saved from Kinetic with Layout > Save a copy as a file (Ctrl+Shift+S).',
  ];
  for (const t of texts) {
    assert.equal(shortcutLabel(t, WIN), t);
    assert.doesNotMatch(shortcutLabel(t, MAC), /\bCtrl\b/);
  }
  assert.equal(shortcutLabel(texts[0], MAC), 'Robot layout downloaded. ⌘Z undoes it.');
  assert.equal(shortcutLabel(texts[4], MAC), 'Choose a .json file saved from Kinetic with Layout > Save a copy as a file (⇧⌘S).');
});

// The files whose toasts, dialogs, and notes name a modifier shortcut. Each such text must pass through shortcutLabel(...)
// (or be a `shortcut` prop, which Menu.tsx and IconButton label), so a Mac shows ⌘ instead of Ctrl.
const SHORTCUT_TEXT_FILES = [
  'dashboard/layoutFiles.ts',
  'dashboard/layoutSaving.ts',
  'dashboard/layoutWidgets.ts',
  'dashboard/layoutPersistence.ts',
  'dashboard/dialogs.tsx',
  'dashboard/defaultLayout.ts',
  'dashboard/TabBar.tsx',
  'dashboard/TopicTree.tsx',
  'dashboard/NewDefaultsDialog.tsx',
  'practice/EventsList.tsx',
  'practice/Scorer.tsx',
];

/**
 * Every string, template piece, or JSX text in `src` that names a Ctrl shortcut, with whether it is wrapped
 * (inside a shortcutLabel(...) call, or the value of a `shortcut` property or JSX attribute). Comments are not part of
 * the syntax tree, so the shortcuts that comments mention are not counted.
 */
function ctrlTexts(fileName, src) {
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const isWrapped = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'shortcutLabel') return true;
      if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'shortcut') return true;
      if (ts.isJsxAttribute(p) && p.name.getText(sf) === 'shortcut') return true;
    }
    return false;
  };
  const visit = (node) => {
    const text =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)
        ? node.text
        : null;
    if (text && /\bCtrl\+/.test(text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      found.push({ where: `${fileName}:${line + 1}`, text: text.trim(), wrapped: isWrapped(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test('ctrlTexts finds an unwrapped Ctrl text and ignores comments', () => {
  const src = [
    "// Ctrl+Z in a comment",
    "/* Ctrl+Y in a block comment */",
    "notify('Done. Ctrl+Z undoes it.');",
    "notify(shortcutLabel(`Copied ${n}. Press Ctrl+V to paste.`));",
    "const item = { label: 'Undo', shortcut: 'Ctrl+Z' };",
    "const el = <p>Press Ctrl+S to save. {shortcutLabel('Ctrl+Z')} undoes it.</p>;",
  ].join('\n');
  const got = ctrlTexts('sample.tsx', src).map((t) => [t.where, t.wrapped]);
  assert.deepEqual(got, [
    ['sample.tsx:3', false],
    ['sample.tsx:4', true],
    ['sample.tsx:5', true],
    ['sample.tsx:6', false],
    ['sample.tsx:6', true],
  ]);
});

test('toast and dialog texts that name shortcuts go through shortcutLabel, so they read the Mac way on a Mac', () => {
  for (const rel of SHORTCUT_TEXT_FILES) {
    const src = readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
    const texts = ctrlTexts(rel, src);
    assert.ok(texts.length > 0, `${rel} still names a Ctrl shortcut (if it no longer does, remove it from this list)`);
    for (const t of texts) assert.ok(t.wrapped, `${t.where} shows "${t.text}" without shortcutLabel(...), so a Mac would read Ctrl`);
  }
});

/** The families of a CSS font stack, unquoted. */
const families = (stack) => stack.split(',').map((f) => f.trim().replace(/^'|'$/g, ''));

function checkStack(name, stack) {
  const ui = families(stack.ui);
  const head = families(stack.head);
  const mono = families(stack.mono);
  // Brand fonts first, then the Windows face, then the macOS faces, then the generic family.
  assert.deepEqual(ui.slice(0, 2), ['Inter', 'Segoe UI'], `${name} ui`);
  assert.deepEqual(head.slice(0, 3), ['Archivo', 'Inter', 'Segoe UI'], `${name} head`);
  assert.equal(mono[0], 'Spline Sans Mono', `${name} mono`);
  for (const [fam, win, macs, generic] of [
    [ui, 'Segoe UI', ['-apple-system', 'BlinkMacSystemFont', 'Helvetica Neue'], 'sans-serif'],
    [head, 'Segoe UI', ['-apple-system', 'BlinkMacSystemFont', 'Helvetica Neue'], 'sans-serif'],
    [mono, 'Consolas', ['SF Mono', 'Menlo'], 'monospace'],
  ]) {
    for (const m of macs) {
      assert.ok(fam.includes(m), `${name} has ${m}`);
      assert.ok(fam.indexOf(win) < fam.indexOf(m), `${name}: ${win} before ${m}, so Windows renders as before`);
    }
    assert.equal(fam[fam.length - 1], generic, `${name} ends with ${generic}`);
  }
}

test('canvas font stacks: brand fonts, then Windows, then macOS fallbacks', async () => {
  checkStack('controllers/sheetLayout', CONTROLLER_STACK);
  // fieldSheetLayout.ts and textFit.ts import modules node cannot load directly; read their tables as text.
  const table = (rel, name) => {
    const src = readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
    const body = src.slice(src.indexOf(name), src.indexOf('};', src.indexOf(name)));
    const pick = (k) => new RegExp(`\\b${k}: "([^"]+)"`).exec(body)?.[1];
    return { head: pick('head'), ui: pick('ui'), mono: pick('mono') };
  };
  checkStack('field/fieldSheetLayout', table('field/fieldSheetLayout.ts', 'SHEET_FONT_STACK'));
  checkStack('widgets/basic/textFit', table('widgets/basic/textFit.ts', 'FACE_FALLBACK'));
});
