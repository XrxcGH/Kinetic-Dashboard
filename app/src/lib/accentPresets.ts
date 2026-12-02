// Team-color presets (pure, no imports), so node tests and the UI audit's accent sweep can load them.
// lib/appearance.ts re-exports every name here, so existing imports keep working.

export interface AccentPreset {
  name: string;
  hex: string;
}

export const DEFAULT_ACCENT = '#6b4a94'; // Iris

/** Team-color presets shown in Settings.  Iris is the default look from brand.css. */
export const ACCENT_PRESETS: AccentPreset[] = [
  { name: 'Iris', hex: DEFAULT_ACCENT },
  { name: 'Violet', hex: '#7a4fd0' },
  { name: 'Orchid', hex: '#a2509e' },
  { name: 'Indigo', hex: '#4a57b8' },
  { name: 'Teal', hex: '#237f86' },
  { name: 'Moss', hex: '#3f7355' },
  { name: 'Ember', hex: '#b8452a' },
  { name: 'Gold', hex: '#c58a0a' },
  { name: 'Slate', hex: '#56617a' },
];
