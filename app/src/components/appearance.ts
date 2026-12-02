// Appearance settings applied to the whole app: the "Team color" (app setting `accentColor`) and the card corner
// radius (app setting `cornerRadius`).  brand.css holds the defaults (Iris, 12 px); this module only overrides the
// CSS variables on <html> when a setting differs, and removes the overrides when it is back at the default.
// Every derived text/background pair, including the hover, focus, and selected states, is pushed to WCAG AA (4.5:1)
// by lightening or darkening the team color away from its text color.
import { useLayoutEffect } from 'react';
import { useAppSetting } from './appSettings';
import { useTheme, type ThemeName } from '../lib/theme';

export interface AccentPreset {
  name: string;
  hex: string;
}

export const DEFAULT_ACCENT = '#6b4a94'; // Iris
export const DEFAULT_CORNER_RADIUS = 12;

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

// ------------------------------------------------------------------------------------------------ color math

type Rgb = [number, number, number];
const HEX = /^#?([0-9a-f]{6})$/i;

export function parseHex(hex: string | undefined | null): Rgb | null {
  const m = HEX.exec((hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: Rgb): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Moves `color` toward `toward` in small steps until it has at least `ratio` contrast against `against`. */
function untilContrast(color: Rgb, against: Rgb, toward: Rgb, ratio = 4.5): Rgb {
  let c = color;
  for (let i = 0; i <= 40 && contrast(c, against) < ratio; i++) c = mix(color, toward, i / 40);
  return c;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Moves `color` toward `toward` in small steps until `ok` holds (or `toward` is reached). */
function untilAll(color: Rgb, toward: Rgb, ok: (c: Rgb) => boolean): Rgb {
  for (let i = 0; i <= 40; i++) {
    const c = mix(color, toward, i / 40);
    if (ok(c)) return c;
  }
  return toward;
}

/** `c` at opacity `a` composited over the opaque `bg`. */
function over(c: Rgb, a: number, bg: Rgb): Rgb {
  return mix(bg, c, a);
}

/** Surfaces and inks of each theme (the values of brand.css) that the derived colors must read on. */
const THEME: Record<
  ThemeName,
  { paper: Rgb; ink: Rgb; bg: Rgb; bg2: Rgb; panel: Rgb; panel2: Rgb; panelHover: Rgb; tabText: Rgb; softA: number; headHoverA: number }
> = {
  dark: {
    paper: [251, 248, 255],
    ink: [26, 18, 40],
    bg: [21, 16, 31],
    bg2: [17, 12, 26],
    panel: [31, 24, 50],
    panel2: [40, 31, 64],
    panelHover: [50, 39, 78],
    tabText: [233, 224, 247],
    softA: 0.16,
    headHoverA: 0.24,
  },
  light: {
    paper: [251, 248, 255],
    ink: [30, 21, 48],
    bg: [246, 242, 251],
    bg2: [238, 231, 247],
    panel: [253, 251, 255],
    panel2: [244, 238, 250],
    panelHover: [235, 226, 246],
    tabText: [239, 232, 249],
    softA: 0.11,
    headHoverA: 0.2,
  },
};

/** Dark and light tints laid over a title bar under a hovered button (--card-head-hover). */
const HEAD_HOVER_DARK: Rgb = [17, 10, 28];
const HEAD_HOVER_LIGHT_A = 0.28;
/** --tab-chip-bg (brand.css): the darkening fill of a mode tag on the tab strip. */
const TAB_CHIP: Rgb = [10, 6, 18];
const TAB_CHIP_A = 0.28;

/**
 * CSS variables for a team color in one theme.  Every state shade (hovered, focused, or selected title bar,
 * hovered primary button, hover tint) is derived by moving AWAY from its text color and then clamped again, so
 * each pair stays at 4.5:1 or more by construction.  Lowest ratios over the nine presets in both themes: title
 * text on the bar 4.67, on the active bar 6.13, with the hover tint 6.33; primary button 4.67, hovered 5.72;
 * --accent on surfaces 5.07 and on --accent-soft 4.52; --muted on --accent-soft 4.51; tab text on the strip 4.53.
 */
export function accentVariables(hex: string, theme: ThemeName): Record<string, string> {
  const base = parseHex(hex);
  if (!base) return {};
  const t = THEME[theme];
  const rgba = (c: Rgb, a: number) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${a})`;

  // Title bars: the team color itself, with whichever ink reads better; nudge the color if neither reaches 4.5:1.
  const lightText = contrast(t.paper, base) >= contrast(t.ink, base);
  const headText = lightText ? t.paper : t.ink;
  const headAway = lightText ? BLACK : WHITE;
  const head = untilContrast(base, headText, headAway);
  // Hover tint for buttons on the bar: a dark veil under light text, a light veil under ink text.
  const hoverTint: Rgb = lightText ? HEAD_HOVER_DARK : WHITE;
  const hoverA = lightText ? t.headHoverA : HEAD_HOVER_LIGHT_A;
  // Hovered, focused, or selected card: a visible step away from the text color (never toward it), clamped so the
  // text also reads with the hover tint on top.
  const headActive = untilAll(mix(head, headAway, 0.16), headAway, (c) => contrast(c, headText) >= 4.5 && contrast(over(hoverTint, hoverA, c), headText) >= 4.5);

  // Tab strip: a darker shade that the light tab text reads on, also on a hovered tab (a 14% --tab-text wash) and on
  // a mode tag of a hovered tab (--tab-chip-bg over that wash).
  const strip = untilAll(mix(head, BLACK, 0.28), BLACK, (c) => {
    const hovered = over(t.tabText, 0.14, c);
    return contrast(c, t.tabText) >= 4.5 && contrast(hovered, t.tabText) >= 4.5 && contrast(over(TAB_CHIP, TAB_CHIP_A, hovered), t.tabText) >= 4.5;
  });

  // Accent for text, icons, and focus rings: must read on the panels of this theme, and on its own soft tint
  // (selected rows, menu focus) over every surface.
  const surfaces = [t.bg, t.bg2, t.panel, t.panel2];
  const accentOk = (c: Rgb) => contrast(c, t.panelHover) >= 4.5 && surfaces.every((s) => contrast(c, over(c, t.softA, s)) >= 4.5);
  const accent = theme === 'dark' ? untilAll(mix(base, WHITE, 0.35), WHITE, accentOk) : untilAll(base, BLACK, accentOk);
  const accentStrong = theme === 'dark' ? mix(accent, WHITE, 0.3) : mix(accent, BLACK, 0.28);
  const accentText = contrast(t.paper, accent) >= contrast(t.ink, accent) ? t.paper : t.ink;

  // Primary buttons: the team color with readable text; the hover moves away from the text too.
  const btnLight = contrast(t.paper, base) >= contrast(t.ink, base);
  const btnText = btnLight ? t.paper : t.ink;
  const btnAway = btnLight ? BLACK : WHITE;
  const btn = untilContrast(base, btnText, btnAway);
  const btnHover = untilContrast(mix(btn, btnAway, 0.12), btnText, btnAway);

  // Active tab pill.
  const tabActiveBg = theme === 'dark' ? mix(base, WHITE, 0.82) : t.panel;
  const tabActiveText = untilContrast(mix(base, BLACK, 0.45), tabActiveBg, BLACK);

  return {
    '--card-head-bg': toHex(head),
    '--card-head-bg-active': toHex(headActive),
    '--card-head-text': toHex(headText),
    '--card-head-hover': rgba(hoverTint, hoverA),
    '--tabstrip-bg': toHex(strip),
    '--tab-active-bg': toHex(tabActiveBg),
    '--tab-active-text': toHex(tabActiveText),
    '--accent': toHex(accent),
    '--accent-strong': toHex(accentStrong),
    '--accent-soft': rgba(accent, theme === 'dark' ? 0.16 : 0.11),
    '--accent-text': toHex(accentText),
    '--btn-primary-bg': toHex(btn),
    '--btn-primary-hover': toHex(btnHover),
    '--btn-primary-text': toHex(btnText),
    '--info': toHex(accent),
    '--info-soft': rgba(accent, theme === 'dark' ? 0.14 : 0.1),
    '--grid-line': rgba(accent, theme === 'dark' ? 0.07 : 0.08),
    '--grid-line-strong': rgba(accent, theme === 'dark' ? 0.18 : 0.22),
    '--bg-glow': rgba(base, theme === 'dark' ? 0.2 : 0.08),
    '--iris': toHex(head),
    '--iris-light': toHex(theme === 'dark' ? accent : mix(base, WHITE, 0.45)),
    '--iris-deep': toHex(strip),
  };
}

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
