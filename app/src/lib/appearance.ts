// Appearance settings applied to the whole app: the theme colors (app setting `themeColors`, THEME-SPEC section 2.6;
// the old `accentColor` is mapped at read time by ./themeModel.ts) and the card corner radius (app setting
// `cornerRadius`).  brand.css holds the defaults (Iris, 12 px).
//   Theme  the default (Iris) writes nothing: brand.css as is, so the default look is pixel-identical by construction.
//          Graphite is <html data-theme-colors="graphite"> (its blocks are in brand.css).  Any other theme is one
//          <style id="kinetic-theme"> with both mode blocks (derived by ./themeEngine.ts, every pair pushed to WCAG AA)
//          and <html data-theme-colors>, so switching dark and light needs no re-derivation; a picker drag shows its
//          preview the same way.
//   Radius inline variables on <html>, removed when the setting is back at the default.
// The presets and the old color names are re-exported here, so existing imports keep working.
import { useEffect, useLayoutEffect } from 'react';
import { useAppSetting } from './appSettings';
import { applyThemeToDocument, migrateThemeColors, overlayColorsFor, syncThemePaint, useResolvedThemeColors, useSavedThemeColors } from './themeColors';
import { themeInputOf } from './themeEngine';
import { registerTitleBarColors, syncTitleBarOverlay } from './theme';

export { contrast, parseHex } from '@shared/colorMath';
export { ACCENT_PRESETS, DEFAULT_ACCENT, type AccentPreset } from './accentPresets';
export { THEME_PRESETS, DEFAULT_THEME_ID, type ThemePreset, type ThemePresetId } from './themePresets';

export const DEFAULT_CORNER_RADIUS = 12;

/** CSS variables for a corner radius in px (cards); the smaller radii scale with it. */
export function radiusVariables(px: number): Record<string, string> {
  const r = Math.max(0, Math.min(20, Math.round(px)));
  return {
    '--radius': `${r}px`,
    '--radius-lg': `${r === 0 ? 0 : r + 4}px`,
    '--radius-md': `${Math.min(10, Math.round(r * 0.83))}px`,
    '--radius-sm': `${Math.min(8, Math.round(r * 0.67))}px`,
    '--radius-xs': `${Math.min(6, Math.round(r * 0.5))}px`,
  };
}

const RADIUS_KEYS = Object.keys(radiusVariables(DEFAULT_CORNER_RADIUS));

function setVariables(keys: string[], values: Record<string, string> | null) {
  const style = document.documentElement.style;
  for (const k of keys) {
    if (values && values[k] != null) style.setProperty(k, values[k]);
    else style.removeProperty(k);
  }
}

// The Electron caption overlay asks for the saved theme's derived title bar on every window.setTitleBar call
// (lib/theme.ts cannot import this module: a cycle through the title bar).
registerTitleBarColors(overlayColorsFor);

/**
 * Keeps the document in step with the appearance settings.  Layout effects, so the theme and the variables are in place
 * before any widget's passive effect redraws a canvas.  Mount it once through <AppearanceSync /> (App.tsx): a picker
 * drag changes the preview on every animation frame, and only that empty component should re-render for it, not the app.
 */
export function useAppearance() {
  const shown = useResolvedThemeColors();
  const saved = useSavedThemeColors();
  const [cornerRadius] = useAppSetting<number>('cornerRadius', DEFAULT_CORNER_RADIUS);

  useLayoutEffect(() => {
    applyThemeToDocument(themeInputOf(shown));
  }, [shown.isDefault, shown.id, shown.primary, shown.accent]); // eslint-disable-line react-hooks/exhaustive-deps -- its colors are the key

  useEffect(() => {
    void migrateThemeColors();
  }, []);

  // The saved theme (never a drag preview): the caption overlay colors and the first paint of the next launch.
  const savedKey = saved.isDefault ? '' : `${saved.id}-${saved.primary}-${saved.accent}`;
  useEffect(() => {
    void syncTitleBarOverlay();
    void syncThemePaint();
  }, [savedKey]);

  useLayoutEffect(() => {
    const r = typeof cornerRadius === 'number' && Number.isFinite(cornerRadius) ? cornerRadius : DEFAULT_CORNER_RADIUS;
    setVariables(RADIUS_KEYS, Math.round(r) === DEFAULT_CORNER_RADIUS ? null : radiusVariables(r));
  }, [cornerRadius]);
}

/** Renders nothing; mounts useAppearance() in its own component, so preview frames never re-render the app shell. */
export function AppearanceSync(): null {
  useAppearance();
  return null;
}
