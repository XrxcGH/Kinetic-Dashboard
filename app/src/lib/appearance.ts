// Appearance settings applied to the whole app: the "Team color" (app setting `accentColor`) and the card corner
// radius (app setting `cornerRadius`).  brand.css holds the defaults (Iris, 12 px); this module only overrides the
// CSS variables on <html> when a setting differs, and removes the overrides when it is back at the default.
// Every derived text/background pair, including the hover, focus, and selected states, is pushed to WCAG AA (4.5:1)
// by lightening or darkening the team color away from its text color.  The color math lives in shared/colorMath.ts,
// the presets in ./accentPresets.ts, and the theme surface table and accentVariables() in ./accent.ts (all pure); the
// old names are re-exported here, so no importer changes.
import { useLayoutEffect } from 'react';
import { parseHex, toHex } from '@shared/colorMath';
import { accentVariables } from './accent';
import { DEFAULT_ACCENT } from './accentPresets';
import { useAppSetting } from './appSettings';
import { useTheme } from './theme';

export { contrast, parseHex } from '@shared/colorMath';
export { ACCENT_PRESETS, DEFAULT_ACCENT, type AccentPreset } from './accentPresets';
export { accentVariables } from './accent';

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

const ACCENT_KEYS = Object.keys(accentVariables(DEFAULT_ACCENT, 'dark'));
const RADIUS_KEYS = Object.keys(radiusVariables(DEFAULT_CORNER_RADIUS));

function setVariables(keys: string[], values: Record<string, string> | null) {
  const style = document.documentElement.style;
  for (const k of keys) {
    if (values && values[k] != null) style.setProperty(k, values[k]);
    else style.removeProperty(k);
  }
}

/**
 * Mount once (App.tsx): keeps the CSS variables in step with the appearance settings and the theme.  Layout effects,
 * so the variables are on <html> before any widget's passive effect redraws a canvas for the new theme.
 */
export function useAppearance() {
  const theme = useTheme((s) => s.theme);
  const [accentColor] = useAppSetting<string>('accentColor', '');
  const [cornerRadius] = useAppSetting<number>('cornerRadius', DEFAULT_CORNER_RADIUS);

  useLayoutEffect(() => {
    const rgb = parseHex(accentColor);
    const isDefault = !rgb || toHex(rgb) === DEFAULT_ACCENT;
    setVariables(ACCENT_KEYS, isDefault ? null : accentVariables(accentColor, theme));
  }, [accentColor, theme]);

  useLayoutEffect(() => {
    const r = typeof cornerRadius === 'number' && Number.isFinite(cornerRadius) ? cornerRadius : DEFAULT_CORNER_RADIUS;
    setVariables(RADIUS_KEYS, Math.round(r) === DEFAULT_CORNER_RADIUS ? null : radiusVariables(r));
  }, [cornerRadius]);
}
