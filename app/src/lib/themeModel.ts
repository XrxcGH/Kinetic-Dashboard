// The `themeColors` app setting (THEME-SPEC sections 1.2 and 1.4): the selected preset or a custom primary and accent,
// its normalization (never throws, never gives a broken pair), what it resolves to, and the read-time migration from
// the old "Team color" setting `accentColor`.  Pure (no React, no DOM), so node tests and the UI audit load it.
//
// Migration is read-time only: `themeColors` wins when it is an object with a `preset` string; otherwise the legacy
// `accentColor` is mapped (fromLegacyAccent).  Nothing is rewritten at start-up; the first change in Settings writes
// `themeColors`, and `accentColor` is left in place (a downgrade still finds it) and never read again.  Old preset ids
// map to today's (LEGACY_PRESET_IDS).  The one exception is preReleaseGraphite(): a test build before 1.9.12 saved its
// Groundwork default as 'iris', and lib/themeColors.ts rewrites that once to 'graphite'.
import { THEME_PRESETS, DEFAULT_THEME_ID, GRAPHITE_THEME_ID, themePreset, type ThemePresetId } from './themePresets.ts';

export type { ThemePresetId } from './themePresets.ts';

export interface ThemeColorsSetting {
  /** The selected preset, or 'custom'.  Default 'iris'. */
  preset: ThemePresetId | 'custom';
  /** The custom slot: kept when a preset is selected, so going back to Custom restores it.  Lowercase '#rrggbb' or ''. */
  primary: string;
  accent: string;
  /** Custom only: the accent follows the primary (the "Use the primary for the accent" option). */
  linkAccent: boolean;
  /** The preset the custom slot was seeded from; "Reset to <preset>" in each picker goes back to its colors. */
  from: ThemePresetId;
}

export const THEME_COLORS_KEY = 'themeColors';
/** The old "Team color" setting: read when `themeColors` is missing, never written. */
export const LEGACY_ACCENT_KEY = 'accentColor';
/** Iris, the Kinetic purple: the default primary and accent. */
export const IRIS_HEX = '#6b4a94';

export const DEFAULT_THEME_COLORS: ThemeColorsSetting = { preset: 'iris', primary: '', accent: '', linkAccent: false, from: 'iris' };

export interface ResolvedThemeColors {
  id: ThemePresetId | 'custom';
  /** "Iris" (the default), "Graphite", "Violet", "Custom" */
  name: string;
  /** What the engine derives from: lowercase '#rrggbb'. */
  primary: string;
  accent: string;
  /**
   * The Iris default: no overrides at all (brand.css as is).  The preset 'iris', or a custom slot that is Iris / Iris
   * (an empty one seeded from Iris included).  Graphite is never the default, though its accent is Iris too.
   */
  isDefault: boolean;
}

const HEX6 = /^#?([0-9a-f]{6})$/i;

/** A stored hex: trimmed, 6 digits (the # optional), lowercased with a #; anything else ''. */
export function normalizeHex(v: unknown): string {
  if (typeof v !== 'string') return '';
  const m = HEX6.exec(v.trim());
  return m ? `#${m[1].toLowerCase()}` : '';
}

/**
 * Preset ids (and names) saved by earlier builds, read for at least one release: the purple look was 'iris' in 1.9.11
 * and 'ink' ("Iris Ink") in test builds before 1.9.12; the Groundwork product look is Graphite.  Matched case-blind,
 * with spaces as hyphens.
 */
export const LEGACY_PRESET_IDS: Readonly<Record<string, ThemePresetId>> = {
  ink: 'iris',
  'iris-ink': 'iris',
  'purple-ink': 'iris',
  purple: 'iris',
  groundwork: 'graphite',
};

/** A saved preset id as today's id: a known id as it is, an old one mapped (LEGACY_PRESET_IDS), anything else null. */
export function presetIdOf(v: unknown): ThemePresetId | null {
  if (typeof v !== 'string') return null;
  if (themePreset(v)) return v as ThemePresetId;
  const k = v.trim().toLowerCase().replace(/\s+/g, '-');
  if (themePreset(k)) return k as ThemePresetId;
  return LEGACY_PRESET_IDS[k] ?? null;
}

/** The app setting a test build before 1.9.12 wrote on its first launch (its Groundwork notice); never written now. */
export const PRE_RELEASE_NOTICE_KEY = 'groundworkNotice';

/**
 * True when the saved `themeColors` is a pre-1.9.12 test build's explicit Groundwork choice: that build wrote
 * `groundworkNotice` and stored its Groundwork default under the id 'iris'.  Those users keep the Groundwork look, now
 * Graphite.  A 1.9.11 install never has the flag, so its 'iris' stays Iris.
 */
export function preReleaseGraphite(raw: unknown, preReleaseNotice: unknown): boolean {
  return preReleaseNotice === true && !!raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as { preset?: unknown }).preset === DEFAULT_THEME_ID;
}

/** The setting an old `accentColor` value means (THEME-SPEC 1.4); also what a plain hex string means to exportPalette(). */
export function fromLegacyAccent(hex: unknown): ThemeColorsSetting {
  const h = normalizeHex(hex);
  if (!h || h === IRIS_HEX) return { ...DEFAULT_THEME_COLORS };
  const p = THEME_PRESETS.find((x) => x.accent === h);
  if (p) return { ...DEFAULT_THEME_COLORS, preset: p.id, from: p.id };
  return { preset: 'custom', primary: h, accent: h, linkAccent: true, from: DEFAULT_THEME_ID };
}

/**
 * The `themeColors` setting, normalized.  `raw` that is not an object with a `preset` string falls back to the legacy
 * `accentColor` (`legacyAccent`).  An unknown preset is Iris; a primary or accent that is not a 6-digit hex is ''; a
 * non-boolean linkAccent is false; an unknown `from` is Iris.
 */
export function normalizeThemeColors(raw: unknown, legacyAccent?: unknown): ThemeColorsSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof (raw as { preset?: unknown }).preset !== 'string') return fromLegacyAccent(legacyAccent);
  const o = raw as Record<string, unknown>;
  const preset = o.preset === 'custom' ? 'custom' : (presetIdOf(o.preset) ?? DEFAULT_THEME_ID);
  return {
    preset,
    primary: normalizeHex(o.primary),
    accent: normalizeHex(o.accent),
    linkAccent: o.linkAccent === true,
    from: presetIdOf(o.from) ?? DEFAULT_THEME_ID,
  };
}

/**
 * What a (normalized) setting draws with.  A preset gives its primary and accent.  Custom gives `primary` and
 * (linkAccent ? primary : accent); a custom slot with no primary resolves as its `from` preset (the screen is never
 * broken), and an unlinked custom slot with no accent resolves as linked.  `isDefault`: see above.
 */
export function resolveThemeColors(s: ThemeColorsSetting): ResolvedThemeColors {
  const n = normalizeThemeColors(s);
  const fromPreset = themePreset(n.from) ?? THEME_PRESETS[0];
  let id: ThemePresetId | 'custom' = n.preset;
  let name: string;
  let primary: string;
  let accent: string;
  let isDefault = false;
  if (n.preset === 'custom') {
    name = 'Custom';
    if (!n.primary) {
      primary = fromPreset.primary;
      accent = fromPreset.accent;
    } else {
      primary = n.primary;
      accent = n.linkAccent || !n.accent ? n.primary : n.accent;
    }
    isDefault = primary === IRIS_HEX && accent === IRIS_HEX;
  } else {
    const p = themePreset(n.preset) ?? THEME_PRESETS[0];
    id = p.id;
    name = p.name;
    primary = p.primary;
    accent = p.accent;
    isDefault = p.id === DEFAULT_THEME_ID;
  }
  return { id, name, primary, accent, isDefault };
}

/** Both steps at once: the resolved theme of the raw `themeColors` and `accentColor` values. */
export function resolveThemeSetting(raw: unknown, legacyAccent?: unknown): ResolvedThemeColors {
  return resolveThemeColors(normalizeThemeColors(raw, legacyAccent));
}

/** The default theme, resolved (Iris). */
export const DEFAULT_RESOLVED_THEME: ResolvedThemeColors = resolveThemeColors(DEFAULT_THEME_COLORS);

/** True for the Graphite preset (brand.css's graphite blocks, never derived). */
export function isGraphite(r: { id: string }): boolean {
  return r.id === GRAPHITE_THEME_ID;
}
