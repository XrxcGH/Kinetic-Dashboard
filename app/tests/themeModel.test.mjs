// The theme setting and presets (THEME-SPEC sections 1.2 to 1.4): src/lib/themeModel.ts and src/lib/themePresets.ts.
//   migration   the old `accentColor` value maps to the default, a preset, or a linked custom theme (read-time only)
//   normalize   unknown presets, bad hexes, missing custom colors, and odd types never give a broken pair
//   presets     the table of 1.3: order, ids, the accents of ACCENT_PRESETS, and each primary from its accent
// Run: npm test   (Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromOklch, parseHex, toHex, toOklch } from '../shared/colorMath.ts';
import { ACCENT_PRESETS, DEFAULT_ACCENT } from '../src/lib/accentPresets.ts';
import { DEFAULT_THEME_ID, THEME_PRESETS, themePreset } from '../src/lib/themePresets.ts';
import {
  DEFAULT_RESOLVED_THEME,
  DEFAULT_THEME_COLORS,
  IRIS_HEX,
  LEGACY_ACCENT_KEY,
  THEME_COLORS_KEY,
  fromLegacyAccent,
  normalizeHex,
  normalizeThemeColors,
  resolveThemeColors,
  resolveThemeSetting,
} from '../src/lib/themeModel.ts';

const HEX = /^#[0-9a-f]{6}$/;

test('presets: Groundwork (Iris) first, then Iris Ink, the 1.3 table in order, accents equal ACCENT_PRESETS, every hex valid and lowercase', () => {
  assert.deepEqual(
    THEME_PRESETS.map((p) => p.id),
    ['iris', 'ink', 'violet', 'orchid', 'indigo', 'teal', 'moss', 'ember', 'gold', 'slate'],
  );
  assert.equal(DEFAULT_THEME_ID, 'iris');
  // Iris Ink is the Iris pair again (the purple look Groundwork replaced as the default); the rest follow ACCENT_PRESETS
  const ink = themePreset('ink');
  assert.deepEqual([ink.name, ink.primary, ink.accent], ['Iris Ink', IRIS_HEX, IRIS_HEX]);
  const table = THEME_PRESETS.filter((p) => p.id !== 'ink');
  assert.equal(table.length, ACCENT_PRESETS.length);
  table.forEach((p, i) => {
    // The default is named Groundwork (Kinetic is a Groundwork Robotics project); its colors keep the name Iris.
    assert.equal(p.name, p.id === 'iris' ? 'Groundwork' : ACCENT_PRESETS[i].name, `${p.id} name`);
    assert.equal(p.accent, ACCENT_PRESETS[i].hex, `${p.id} accent`);
    assert.equal(p.accentName, ACCENT_PRESETS[i].name);
    assert.match(p.primary, HEX, `${p.id} primary`);
    assert.match(p.accent, HEX, `${p.id} accent`);
    assert.ok(p.primaryName.length > 0);
    assert.equal(themePreset(p.id), p);
  });
  assert.equal(THEME_PRESETS[0].primary, DEFAULT_ACCENT);
  assert.equal(THEME_PRESETS[0].accent, DEFAULT_ACCENT);
  assert.equal(IRIS_HEX, DEFAULT_ACCENT);
  assert.equal(themePreset('nope'), undefined);
  assert.deepEqual(
    THEME_PRESETS.map((p) => [p.id, p.primary]),
    [
      ['iris', '#6b4a94'],
      ['ink', '#6b4a94'],
      ['violet', '#634d99'],
      ['orchid', '#81417e'],
      ['indigo', '#4956a0'],
      ['teal', '#006a71'],
      ['moss', '#366a4c'],
      ['ember', '#94402c'],
      ['gold', '#7c5500'],
      ['slate', '#525d76'],
    ],
  );
});

test("presets: each primary is its accent's OKLCH hue at Iris's lightness, chroma min(accent, Iris), gamut-mapped", () => {
  const [L0, C0] = toOklch(parseHex(IRIS_HEX));
  for (const p of THEME_PRESETS) {
    const [, C, H] = toOklch(parseHex(p.accent));
    assert.equal(toHex(fromOklch([L0, Math.min(C, C0), H])), p.primary, p.id);
  }
});

test('migration (1.4): missing, empty, bad, and Iris are the default; a preset accent is that preset; any other hex is linked custom', () => {
  for (const v of [undefined, null, '', '   ', 'teal', '#12345', '#1234567', 42, {}, '#6b4a94', '#6B4A94', ' 6b4a94 ']) {
    assert.deepEqual(fromLegacyAccent(v), DEFAULT_THEME_COLORS, JSON.stringify(v));
    assert.deepEqual(normalizeThemeColors(undefined, v), DEFAULT_THEME_COLORS, JSON.stringify(v));
  }
  // (Iris Ink shares Iris's accent, so an old Iris team color is the default, Groundwork, as before)
  for (const p of THEME_PRESETS.slice(2)) {
    const s = fromLegacyAccent(p.accent.toUpperCase());
    assert.deepEqual(s, { preset: p.id, primary: '', accent: '', linkAccent: false, from: p.id }, p.id);
    const r = resolveThemeColors(s);
    assert.equal(r.id, p.id);
    assert.equal(r.primary, p.primary);
    assert.equal(r.accent, p.accent);
    assert.equal(r.isDefault, false);
  }
  assert.deepEqual(fromLegacyAccent('#c58a0a'), { preset: 'gold', primary: '', accent: '', linkAccent: false, from: 'gold' });
  const custom = fromLegacyAccent('#123456');
  assert.deepEqual(custom, { preset: 'custom', primary: '#123456', accent: '#123456', linkAccent: true, from: 'iris' });
  assert.deepEqual(resolveThemeColors(custom), { id: 'custom', name: 'Custom', primary: '#123456', accent: '#123456', isDefault: false });
  assert.deepEqual(fromLegacyAccent(' ABCDEF '), { preset: 'custom', primary: '#abcdef', accent: '#abcdef', linkAccent: true, from: 'iris' });
});

test('themeColors wins over accentColor once it is an object with a preset string', () => {
  assert.deepEqual(normalizeThemeColors({ preset: 'teal' }, '#123456'), { preset: 'teal', primary: '', accent: '', linkAccent: false, from: 'iris' });
  assert.deepEqual(normalizeThemeColors({ preset: 'iris' }, '#c58a0a'), DEFAULT_THEME_COLORS);
  // not a setting object: the legacy value applies
  for (const raw of [null, 'teal', 5, [], { preset: 3 }, { primary: '#123456' }]) assert.deepEqual(normalizeThemeColors(raw, '#c58a0a').preset, 'gold', JSON.stringify(raw));
  assert.equal(resolveThemeSetting(undefined, '#123456').primary, '#123456');
  assert.equal(resolveThemeSetting({ preset: 'slate' }, '#123456').primary, '#525d76');
  assert.equal(THEME_COLORS_KEY, 'themeColors');
  assert.equal(LEGACY_ACCENT_KEY, 'accentColor');
});

test('normalize: unknown preset -> iris, bad hexes -> "", 3-digit hexes refused in storage, odd linkAccent and from fixed', () => {
  assert.deepEqual(normalizeThemeColors({ preset: 'neon' }), DEFAULT_THEME_COLORS);
  assert.deepEqual(normalizeThemeColors({ preset: 'custom', primary: '#ABC', accent: 'zzzzzz', linkAccent: 'yes', from: 'neon' }), {
    preset: 'custom',
    primary: '',
    accent: '',
    linkAccent: false,
    from: 'iris',
  });
  assert.deepEqual(normalizeThemeColors({ preset: 'custom', primary: ' #A1B2C3 ', accent: 'd4e5f6', linkAccent: true, from: 'gold', extra: 1 }), {
    preset: 'custom',
    primary: '#a1b2c3',
    accent: '#d4e5f6',
    linkAccent: true,
    from: 'gold',
  });
  assert.equal(normalizeHex('#abc'), '');
  assert.equal(normalizeHex('ABCDEF'), '#abcdef');
  assert.equal(normalizeHex(null), '');
  // idempotent
  const s = normalizeThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: false, from: 'teal' });
  assert.deepEqual(normalizeThemeColors(s), s);
});

test('resolve: custom with no primary is its `from` preset; unlinked with no accent is linked; isDefault follows the id', () => {
  const teal = themePreset('teal');
  assert.deepEqual(resolveThemeColors({ preset: 'custom', primary: '', accent: '#ffffff', linkAccent: false, from: 'teal' }), {
    id: 'custom',
    name: 'Custom',
    primary: teal.primary,
    accent: teal.accent,
    isDefault: false,
  });
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '', accent: '', linkAccent: false, from: 'iris' }).isDefault, true);
  const linked = resolveThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '', linkAccent: false, from: 'iris' });
  assert.equal(linked.accent, '#2f6f8f');
  const unlinked = resolveThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: false, from: 'iris' });
  assert.equal(unlinked.accent, '#e0a040');
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: true, from: 'iris' }).accent, '#2f6f8f');
  // a custom Iris / Iris is derived (it looks like Iris Ink), not the default; a preset keeps the custom slot but draws its own colors
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '#6B4A94', accent: '#6b4a94', linkAccent: false, from: 'iris' }).isDefault, false);
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '', accent: '', linkAccent: false, from: 'ink' }).isDefault, false);
  assert.deepEqual(resolveThemeColors({ preset: 'iris', primary: '#123456', accent: '#654321', linkAccent: false, from: 'teal' }), DEFAULT_RESOLVED_THEME);
  assert.deepEqual(DEFAULT_RESOLVED_THEME, { id: 'iris', name: 'Groundwork', primary: IRIS_HEX, accent: IRIS_HEX, isDefault: true });
  for (const p of THEME_PRESETS) {
    const r = resolveThemeColors({ ...DEFAULT_THEME_COLORS, preset: p.id });
    assert.equal(r.name, p.name);
    assert.equal(r.isDefault, p.id === 'iris');
  }
});

test('migration to the Groundwork colors (1.9.10): every saved setting keeps working, and a default user keeps the default', () => {
  const r = (raw, legacy) => resolveThemeSetting(raw, legacy);
  // no setting, the default preset, an old Iris team color, and an empty custom slot seeded from it: Groundwork
  for (const [raw, legacy] of [[undefined, undefined], [{ preset: 'iris' }, undefined], [undefined, '#6b4a94'], [{ preset: 'custom', primary: '', accent: '', linkAccent: false, from: 'iris' }, undefined]]) {
    const t = r(raw, legacy);
    assert.equal(t.isDefault, true, JSON.stringify([raw, legacy]));
    assert.equal(t.name, raw?.preset === 'custom' ? 'Custom' : 'Groundwork');
  }
  // Iris Ink: the Iris pair, derived (not the default)
  const ink = r({ preset: 'ink' });
  assert.deepEqual(ink, { id: 'ink', name: 'Iris Ink', primary: IRIS_HEX, accent: IRIS_HEX, isDefault: false });
  // every other preset, a legacy team color, and Custom are unchanged
  for (const p of THEME_PRESETS.slice(2)) assert.deepEqual([r({ preset: p.id }).primary, r({ preset: p.id }).isDefault], [p.primary, false], p.id);
  assert.equal(r(undefined, '#c58a0a').id, 'gold');
  assert.deepEqual(r({ preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: false, from: 'teal' }), { id: 'custom', name: 'Custom', primary: '#2f6f8f', accent: '#e0a040', isDefault: false });
  // an older Kinetic reading 'ink' falls back to its default (Iris, which was the purple look then)
  assert.equal(normalizeThemeColors({ preset: 'ink' }).preset, 'ink');
});
