// The Settings Theme card (THEME-SPEC section 4): the sentence builders of src/pages/settings/themeNotice.ts (the
// adjusted-for-contrast notice, the status look-alike note, and the gallery's accessible names) on real engine
// results, plus text checks on ThemeCard.tsx, AppearanceTab.tsx, the View menu, and the export dialog copy.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveTheme } from '../src/lib/themeEngine.ts';
import { THEME_PRESETS } from '../src/lib/themePresets.ts';
import {
  NOTICE_TAIL,
  adjustmentNotice,
  adjustmentSentence,
  customCardName,
  lookalikeNotes,
  lookalikeSentence,
  presetCardName,
} from '../src/pages/settings/themeNotice.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const both = (input) => [...deriveTheme(input, 'dark').adjusted, ...deriveTheme(input, 'light').adjusted];

test('the adjusted notice: a light-olive primary in Paper names both hexes and says darker', () => {
  const input = { primary: '#73804d', accent: '#73804d' };
  const lines = adjustmentNotice(both(input), input);
  const paper = lines.find((s) => s.startsWith('Primary in light mode: title bars use #'));
  assert.ok(paper, lines.join('\n'));
  assert.match(paper, /^Primary in light mode: title bars use #[0-9a-f]{6}, a little darker than #73804d, so their text stays readable\.$/);
  assert.equal(lines.at(-1), NOTICE_TAIL);
  assert.equal(lines.filter((s) => s === NOTICE_TAIL).length, 1, 'the tail once');
});

test('the adjusted notice: an olive accent in Ink moves the primary buttons lighter', () => {
  const input = { primary: '#6b4a94', accent: '#808000' };
  const lines = adjustmentNotice(both(input), input);
  const ink = lines.find((s) => s.startsWith('Accent in dark mode: primary buttons use #'));
  assert.ok(ink, lines.join('\n'));
  assert.match(ink, /a little lighter than (#808000|your color), so their text stays readable\.$/);
});

test('the adjusted notice is empty for Iris, and says nothing of title bars that move only a little', () => {
  // (The card shows it for Custom only; a preset may move its button a little, as Teal does in Ink.)
  assert.deepEqual(adjustmentNotice(both(THEME_PRESETS[0]), THEME_PRESETS[0]), []);
  const quiet = { primary: '#80716c', accent: '#80716c' };
  const lines = adjustmentNotice(both(quiet), quiet);
  assert.ok(!lines.some((s) => s.startsWith('Primary in')), `#80716c title bars move less than deltaE 0.02: ${lines.join(' ')}`);
});

test('adjustmentSentence: "your color" when the engine did not start from the user hex; unknown tokens say nothing', () => {
  const a = { token: '--btn-primary-bg', mode: 'dark', from: '#7a7a00', to: '#868600', role: 'accent' };
  assert.equal(adjustmentSentence(a, '#808000'), 'Accent in dark mode: primary buttons use #868600, a little lighter than your color, so their text stays readable.');
  assert.equal(adjustmentSentence({ ...a, token: '--accent' }, '#808000'), null);
  assert.equal(adjustmentSentence({ ...a, role: null }, '#808000'), null);
});

test('look-alike notes: Moss, Ember, and Gold in Paper; never for the others', () => {
  assert.equal(
    lookalikeSentence('light', 'warn'),
    'In light mode, this accent looks like the warning color. Status buttons and chips keep their icons and labels, so they stay clear.',
  );
  assert.equal(lookalikeSentence('dark', 'go'), 'In dark mode, this accent looks like the Go color. Status buttons and chips keep their icons and labels, so they stay clear.');
  const notes = (id, mode) => {
    const p = THEME_PRESETS.find((x) => x.id === id);
    return lookalikeNotes(mode, deriveTheme(p, mode).lookalike);
  };
  assert.match(notes('moss', 'dark')[0], /the Go color/);
  assert.match(notes('ember', 'light')[0], /the Stop color/);
  assert.match(notes('gold', 'light')[0], /the warning color/);
  assert.deepEqual(notes('gold', 'dark'), []);
  for (const id of ['iris', 'violet', 'orchid', 'indigo', 'teal', 'slate']) for (const m of ['dark', 'light']) assert.deepEqual(notes(id, m), [], `${id} ${m}`);
});

test('gallery names: presets name both colors; Custom names its hexes or invites a choice', () => {
  assert.equal(presetCardName(THEME_PRESETS[0]), 'Groundwork, the default: Iris Deep primary and Iris accent');
  assert.equal(presetCardName(THEME_PRESETS[1]), 'Iris Ink: Iris primary and Iris accent');
  assert.equal(presetCardName(THEME_PRESETS.find((p) => p.id === 'teal')), 'Teal: Deep teal primary and Teal accent');
  assert.equal(customCardName({ primary: '', accent: '', linkAccent: false }), 'Custom: choose your own colors');
  assert.equal(customCardName({ primary: '#2f6f8f', accent: '#e0a040', linkAccent: false }), 'Custom: #2f6f8f primary and #e0a040 accent');
  assert.equal(customCardName({ primary: '#2f6f8f', accent: '#e0a040', linkAccent: true }), 'Custom: #2f6f8f primary and #2f6f8f accent');
});

test('the Theme card: copy, gallery semantics, pickers, live apply, and Revert with Undo', () => {
  const src = read('src/pages/settings/ThemeCard.tsx');
  assert.match(src, /id="theme"/);
  assert.match(src, /title="Theme"/);
  assert.match(src, /Groundwork, in Graphite and Paper with Iris chrome, is the default, and Iris Ink is the purple Kinetic look\. Pick a preset, or choose your own primary and accent colors\. Text stays readable on any choice\./);
  assert.match(src, /role="radiogroup" aria-label="Theme presets"/);
  assert.match(src, /rovingKeyDown\(e, CARD_IDS, selected, onSelect\)/);
  assert.match(src, /role="radio"/);
  assert.match(src, /Selected/);
  assert.match(src, /Custom colors/);
  assert.match(src, /Use the primary for the accent/);
  assert.match(src, /Title bars, the tab strip, and the window tint\./);
  assert.match(src, /Links, focus rings, selections, and primary buttons\./);
  assert.match(src, /The accent follows the primary\./);
  // "Reset to <preset>", except the Groundwork seed, which Custom derives as the Iris pair: "Reset to Iris"
  assert.match(src, /Reset to \$\{fromPreset\.id === 'iris' \? 'Iris' : fromPreset\.name\}/);
  assert.match(src, /previewThemeColors\(/);
  assert.match(src, /commitThemeColors\(/);
  assert.match(src, /role="status"/);
  assert.match(src, /Revert to default/);
  assert.match(src, /title="Back to Groundwork, the default"/);
  assert.match(src, /'Theme set back to Groundwork\.'/);
  assert.match(src, /label: 'Undo'/);
  // the old Team color card and its key are gone from Settings (the migration stays in lib/themeModel.ts)
  const tab = read('src/pages/settings/AppearanceTab.tsx');
  assert.doesNotMatch(tab, /TeamColorCard|accentColor|Team color/);
  assert.match(tab, /title="Mode and size"/);
  assert.match(tab, /label="Mode" hint="Every theme has a dark and a light mode\."/);
  assert.match(read('src/pages/SettingsPage.tsx'), /theme: 'appearance'/);
});

test('the View menu says Mode and opens the Theme card; the export dialogs say Mode', () => {
  const menus = read('src/shell/titlebar/appMenus.ts');
  assert.match(menus, /\{ kind: 'title', label: 'Mode' \}/);
  assert.match(menus, /label: 'Theme colors…', onSelect: \(\) => navigate\('settings', \{ section: 'theme' \}\)/);
  const png = read('src/components/export/ExportPngDialog.tsx');
  assert.match(png, /Exports use the theme colors from Settings, kept readable on the chosen mode\./);
  assert.match(png, /<Seg ariaLabel="Mode"/);
  assert.match(read('src/components/export/ExportAllDialog.tsx'), /<Seg ariaLabel="Mode"/);
});
