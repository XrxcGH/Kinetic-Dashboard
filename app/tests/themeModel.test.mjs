// The theme setting and presets (THEME-SPEC sections 1.2 to 1.4): src/lib/themeModel.ts and src/lib/themePresets.ts.
//   migration   the old `accentColor` value maps to the default, a preset, or a linked custom theme (read-time only)
//   normalize   unknown presets, bad hexes, missing custom colors, and odd types never give a broken pair
//   presets     the table of 1.3: order, ids, the accents of ACCENT_PRESETS, and each primary from its accent; Graphite
//   old ids     the preset ids of earlier builds map to today's, and a pre-1.9.12 test build's Groundwork stays Graphite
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
  LEGACY_PRESET_IDS,
  PRE_RELEASE_NOTICE_KEY,
  THEME_COLORS_KEY,
  fromLegacyAccent,
  isGraphite,
  normalizeHex,
  normalizeThemeColors,
  preReleaseGraphite,
  presetIdOf,
  resolveThemeColors,
  resolveThemeSetting,
} from '../src/lib/themeModel.ts';

const HEX = /^#[0-9a-f]{6}$/;

test('presets: Iris first, then Graphite, the 1.3 table in order, accents equal ACCENT_PRESETS, every hex valid and lowercase', () => {
  assert.deepEqual(
    THEME_PRESETS.map((p) => p.id),
    ['iris', 'graphite', 'violet', 'orchid', 'indigo', 'teal', 'moss', 'ember', 'gold', 'slate'],
  );
  assert.equal(DEFAULT_THEME_ID, 'iris');
  // Graphite is fixed (brand.css): its pair is its chrome, Iris Deep title bars and the Iris accent
  assert.deepEqual(themePreset('graphite'), { id: 'graphite', name: 'Graphite', primaryName: 'Iris Deep', primary: '#4e356e', accentName: 'Iris', accent: IRIS_HEX });
  const table = THEME_PRESETS.filter((p) => p.id !== 'graphite');
  assert.equal(table.length, ACCENT_PRESETS.length);
  table.forEach((p, i) => {
    assert.equal(p.name, ACCENT_PRESETS[i].name, `${p.id} name`);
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
      ['graphite', '#4e356e'],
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
  for (const p of THEME_PRESETS.filter((x) => x.id !== 'graphite')) {
    const [, C, H] = toOklch(parseHex(p.accent));
    assert.equal(toHex(fromOklch([L0, Math.min(C, C0), H])), p.primary, p.id);
  }
});

test('migration (1.4): missing, empty, bad, and Iris are the default; a preset accent is that preset; any other hex is linked custom', () => {
  for (const v of [undefined, null, '', '   ', 'teal', '#12345', '#1234567', 42, {}, '#6b4a94', '#6B4A94', ' 6b4a94 ']) {
    assert.deepEqual(fromLegacyAccent(v), DEFAULT_THEME_COLORS, JSON.stringify(v));
    assert.deepEqual(normalizeThemeColors(undefined, v), DEFAULT_THEME_COLORS, JSON.stringify(v));
  }
  // (Graphite shares Iris's accent, so an old Iris team color is the default, Iris, as before)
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

test('resolve: custom with no primary is its `from` preset; unlinked with no accent is linked; isDefault compares hexes', () => {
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
  // a custom Iris / Iris is the default; a preset keeps the custom slot but draws its own colors
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '#6B4A94', accent: '#6b4a94', linkAccent: false, from: 'iris' }).isDefault, true);
  assert.deepEqual(resolveThemeColors({ preset: 'iris', primary: '#123456', accent: '#654321', linkAccent: false, from: 'teal' }), DEFAULT_RESOLVED_THEME);
  assert.deepEqual(DEFAULT_RESOLVED_THEME, { id: 'iris', name: 'Iris', primary: IRIS_HEX, accent: IRIS_HEX, isDefault: true });
  // Graphite is never the default, though its accent is Iris; an empty custom slot seeded from it derives its pair
  assert.deepEqual(resolveThemeColors({ ...DEFAULT_THEME_COLORS, preset: 'graphite' }), { id: 'graphite', name: 'Graphite', primary: '#4e356e', accent: IRIS_HEX, isDefault: false });
  assert.equal(resolveThemeColors({ preset: 'custom', primary: '', accent: '', linkAccent: false, from: 'graphite' }).isDefault, false);
  assert.equal(isGraphite(resolveThemeColors({ ...DEFAULT_THEME_COLORS, preset: 'graphite' })), true);
  assert.equal(isGraphite(DEFAULT_RESOLVED_THEME), false);
  for (const p of THEME_PRESETS) {
    const r = resolveThemeColors({ ...DEFAULT_THEME_COLORS, preset: p.id });
    assert.equal(r.name, p.name);
    assert.equal(r.isDefault, p.id === 'iris');
  }
});

test('old preset ids (1.9.12): the purple look is Iris, Groundwork is Graphite, read case-blind; unknown ids are Iris', () => {
  const r = (raw) => resolveThemeSetting(raw);
  // 1.9.11 stored 'iris' for its default (then named Groundwork, the purple look): it stays Iris
  for (const raw of [undefined, { preset: 'iris' }, { preset: 'custom', primary: '', accent: '', linkAccent: false, from: 'iris' }]) {
    assert.equal(r(raw).isDefault, true, JSON.stringify(raw));
  }
  assert.deepEqual(r({ preset: 'iris' }), DEFAULT_RESOLVED_THEME);
  // test builds before 1.9.12: 'ink' (Iris Ink) is Iris; a Groundwork id or name is Graphite
  for (const v of ['ink', 'iris-ink', 'Iris Ink', 'purple-ink', 'IRIS', ' iris ']) {
    assert.equal(presetIdOf(v), 'iris', v);
    assert.equal(normalizeThemeColors({ preset: v }).preset, 'iris', v);
    assert.equal(r({ preset: v }).isDefault, true, v);
  }
  for (const v of ['graphite', 'Graphite', 'groundwork', 'Groundwork']) {
    assert.equal(presetIdOf(v), 'graphite', v);
    assert.equal(r({ preset: v }).id, 'graphite', v);
  }
  assert.deepEqual(LEGACY_PRESET_IDS, { ink: 'iris', 'iris-ink': 'iris', 'purple-ink': 'iris', purple: 'iris', groundwork: 'graphite' });
  // the custom slot's `from` maps too
  assert.equal(normalizeThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '', linkAccent: true, from: 'ink' }).from, 'iris');
  assert.equal(normalizeThemeColors({ preset: 'custom', primary: '#2f6f8f', accent: '', linkAccent: true, from: 'groundwork' }).from, 'graphite');
  for (const v of ['neon', '', 42, null]) assert.equal(presetIdOf(v), null, String(v));
  assert.equal(normalizeThemeColors({ preset: 'neon' }).preset, 'iris');
});

test('a pre-1.9.12 test build: its saved Groundwork default (stored as iris, with its notice flag) is Graphite; 1.9.11 is not', () => {
  assert.equal(PRE_RELEASE_NOTICE_KEY, 'groundworkNotice');
  assert.equal(preReleaseGraphite({ preset: 'iris' }, true), true);
  assert.equal(preReleaseGraphite({ preset: 'iris', primary: '', accent: '', linkAccent: false, from: 'iris' }, true), true);
  // 1.9.11 never wrote the flag; other presets, Custom, and no saved theme are left alone
  assert.equal(preReleaseGraphite({ preset: 'iris' }, undefined), false);
  assert.equal(preReleaseGraphite({ preset: 'ink' }, true), false);
  assert.equal(preReleaseGraphite({ preset: 'teal' }, true), false);
  assert.equal(preReleaseGraphite({ preset: 'custom', primary: '#6b4a94', accent: '#6b4a94', linkAccent: true, from: 'iris' }, true), false);
  assert.equal(preReleaseGraphite(undefined, true), false);
  assert.equal(preReleaseGraphite('iris', true), false);
});
