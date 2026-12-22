// Theme presets (THEME-SPEC section 1.3): a primary and an accent color per preset.  Pure data with no runtime imports,
// so node tests and the UI audit can load it.  The accents are the team-color presets of ./accentPresets.ts (same
// names and hexes, same order); each primary is that accent's OKLCH hue at Iris's lightness (L 0.4789) with chroma
// min(accent chroma, Iris chroma 0.1192), gamut-mapped, so every title bar sits at Iris's depth and keeps white text.
// Iris (id 'iris', the default) is Kinetic's purple, exactly: brand.css as it is.  Graphite (id 'graphite') is the
// Groundwork product palette of brand.css's graphite blocks: neutral Graphite and Paper surfaces with Iris Deep chrome
// and Iris accents; the engine does not derive it.  tests/themeModel.test.mjs re-derives every other primary and checks
// the accents.

export type ThemePresetId = 'iris' | 'graphite' | 'violet' | 'orchid' | 'indigo' | 'teal' | 'moss' | 'ember' | 'gold' | 'slate';

export interface ThemePreset {
  id: ThemePresetId;
  /** The display name: "Iris" (the default), "Graphite", "Violet" */
  name: string;
  /** The primary's own name ("Amethyst"), for the gallery's accessible names. */
  primaryName: string;
  /** Lowercase '#rrggbb': title bars, the tab strip, and the surfaces' hue. */
  primary: string;
  accentName: string;
  /** Lowercase '#rrggbb': links, focus rings, selections, and primary buttons. */
  accent: string;
}

export const DEFAULT_THEME_ID: ThemePresetId = 'iris';

/**
 * The presets in gallery order: Iris first (the default), then Graphite (its pair is its chrome, Iris Deep title bars
 * and Iris accents, which is what Custom starts from; on screen it is brand.css's graphite blocks, never derived).
 */
export const THEME_PRESETS: readonly ThemePreset[] = [
  { id: 'iris', name: 'Iris', primaryName: 'Iris', primary: '#6b4a94', accentName: 'Iris', accent: '#6b4a94' },
  { id: 'graphite', name: 'Graphite', primaryName: 'Iris Deep', primary: '#4e356e', accentName: 'Iris', accent: '#6b4a94' },
  { id: 'violet', name: 'Violet', primaryName: 'Amethyst', primary: '#634d99', accentName: 'Violet', accent: '#7a4fd0' },
  { id: 'orchid', name: 'Orchid', primaryName: 'Plum', primary: '#81417e', accentName: 'Orchid', accent: '#a2509e' },
  { id: 'indigo', name: 'Indigo', primaryName: 'Deep indigo', primary: '#4956a0', accentName: 'Indigo', accent: '#4a57b8' },
  { id: 'teal', name: 'Teal', primaryName: 'Deep teal', primary: '#006a71', accentName: 'Teal', accent: '#237f86' },
  { id: 'moss', name: 'Moss', primaryName: 'Forest', primary: '#366a4c', accentName: 'Moss', accent: '#3f7355' },
  { id: 'ember', name: 'Ember', primaryName: 'Rust', primary: '#94402c', accentName: 'Ember', accent: '#b8452a' },
  { id: 'gold', name: 'Gold', primaryName: 'Bronze', primary: '#7c5500', accentName: 'Gold', accent: '#c58a0a' },
  { id: 'slate', name: 'Slate', primaryName: 'Blue-gray', primary: '#525d76', accentName: 'Slate', accent: '#56617a' },
];

/** The fixed preset the engine does not derive (brand.css's graphite blocks). */
export const GRAPHITE_THEME_ID: ThemePresetId = 'graphite';

/** The preset with this id, or undefined. */
export function themePreset(id: unknown): ThemePreset | undefined {
  return THEME_PRESETS.find((p) => p.id === id);
}
