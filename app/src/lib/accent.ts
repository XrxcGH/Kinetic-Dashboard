// The team color ("Team color" app setting `accentColor`) as CSS variables: on screen for each app theme
// (accentVariables, applied by lib/appearance.ts) and for exported images (exportAccent, read by lib/exportPalette.ts).
// Pure: the only runtime import is the shared color math, so `node --test` loads it (tests/export-contrast.test.mjs and
// the accent snapshot check).  The color math lives in shared/colorMath.ts and the presets in ./accentPresets.ts.
// Every derived text/background pair, including the hover, focus, and selected states, is pushed to WCAG AA (4.5:1)
// by lightening or darkening the team color away from its text color.
import { BLACK, WHITE, contrast, mix, over, parseHex, toHex, untilAll, untilContrast, type Rgb } from '../../shared/colorMath.ts';
import type { ThemeName } from './theme';

/** Exported image themes: Ink (dark), Paper (light), and Print (white). */
export type ExportTheme = 'ink' | 'paper' | 'print';
export const EXPORT_THEMES: readonly ExportTheme[] = ['ink', 'paper', 'print'];

/** Surfaces and inks of a theme (the values of brand.css) that the derived colors must read on. */
export interface ThemeSurfaces {
  paper: Rgb;
  ink: Rgb;
  bg: Rgb;
  bg2: Rgb;
  panel: Rgb;
  panel2: Rgb;
  panelHover: Rgb;
  tabText: Rgb;
  /** --muted (brand.css): secondary text, which also sits on --accent-soft (a focused menu item, a selected row). */
  muted: Rgb;
  softA: number;
  headHoverA: number;
}

/** Surfaces and inks of each app theme (the values of brand.css). */
export const THEME: Record<ThemeName, ThemeSurfaces> = {
  dark: {
    paper: [251, 248, 255],
    ink: [26, 18, 40],
    bg: [21, 16, 31],
    bg2: [17, 12, 26],
    panel: [31, 24, 50],
    panel2: [40, 31, 64],
    panelHover: [50, 39, 78],
    tabText: [233, 224, 247],
    muted: [170, 159, 194],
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
    muted: [95, 83, 120],
    softA: 0.11,
    headHoverA: 0.2,
  },
};

/**
 * Surfaces of each export theme: Ink is the dark row, Paper the light row, and Print the light row on white (the same
 * values as the surface tokens of EXPORT_TOKENS.print in ./exportTokens.ts; a test keeps them in step).
 */
export const EXPORT_SURFACES: Record<ExportTheme, ThemeSurfaces> = {
  ink: THEME.dark,
  paper: THEME.light,
  print: { ...THEME.light, bg: [255, 255, 255], bg2: [248, 246, 251], panel: [255, 255, 255], panel2: [248, 246, 251], panelHover: [241, 236, 247] },
};

/** --field-bg of each export theme (EXPORT_TOKENS), which --export-accent-line must also read on. */
export const EXPORT_FIELD_BG: Record<ExportTheme, Rgb> = {
  ink: [24, 18, 38],
  paper: [238, 231, 247],
  print: [255, 255, 255],
};

/** The app theme whose rules an export theme follows (dark or light derivation). */
export function exportMode(theme: ExportTheme): ThemeName {
  return theme === 'ink' ? 'dark' : 'light';
}

/** A color as it is written out (#rrggbb, whole channels). */
const rounded = (c: Rgb): Rgb => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];

/** Dark and light tints laid over a title bar under a hovered button (--card-head-hover). */
const HEAD_HOVER_DARK: Rgb = [17, 10, 28];
const HEAD_HOVER_LIGHT_A = 0.28;
/** --tab-chip-bg (brand.css): the darkening fill of a mode tag on the tab strip. */
const TAB_CHIP: Rgb = [10, 6, 18];
const TAB_CHIP_A = 0.28;

/**
 * CSS variables for a team color on one theme's surfaces (`mode` picks the dark or light derivation).  Every state
 * shade (hovered, focused, or selected title bar, hovered primary button, hover tint) is derived by moving AWAY from
 * its text color and then clamped again, so each pair stays at 4.5:1 or more by construction.  Lowest ratios over the
 * nine presets in both app themes: title text on the bar 4.67, on the active bar 6.13, with the hover tint 6.33;
 * primary button 4.67, hovered 5.72; --accent on surfaces 5.07 and on --accent-soft 4.52; --muted on --accent-soft
 * 4.51; tab text on the strip 4.53.  An empty or invalid hex gives {}.
 */
export function accentVariablesOn(hex: string, t: ThemeSurfaces, mode: ThemeName): Record<string, string> {
  const base = parseHex(hex);
  if (!base) return {};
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
  // a mode tag of a hovered tab (--tab-chip-bg over that wash).  The tab text is also the focus ring of everything on
  // the strip (--tabstrip-tool-ring in brand.css), so this 4.5:1 covers the ring's 3:1 for every team color;
  // --card-head-text cannot be the ring here, since a light title bar (Gold) has dark text and the strip is dark.
  const strip = untilAll(mix(head, BLACK, 0.28), BLACK, (c) => {
    const hovered = over(t.tabText, 0.14, c);
    return contrast(c, t.tabText) >= 4.5 && contrast(hovered, t.tabText) >= 4.5 && contrast(over(TAB_CHIP, TAB_CHIP_A, hovered), t.tabText) >= 4.5;
  });

  // Accent for text, icons, and focus rings: must read on the panels of this theme, and on its own soft tint
  // (selected rows, menu focus) over every surface.
  const surfaces = [t.bg, t.bg2, t.panel, t.panel2];
  const accentOk = (c: Rgb) => contrast(c, t.panelHover) >= 4.5 && surfaces.every((s) => contrast(c, over(c, t.softA, s)) >= 4.5);
  const accent = mode === 'dark' ? untilAll(mix(base, WHITE, 0.35), WHITE, accentOk) : untilAll(base, BLACK, accentOk);
  const accentStrong = mode === 'dark' ? mix(accent, WHITE, 0.3) : mix(accent, BLACK, 0.28);
  const accentText = contrast(t.paper, accent) >= contrast(t.ink, accent) ? t.paper : t.ink;

  // Primary buttons: the title-bar color and text; the hover moves away from the text too.
  const btn = head;
  const btnHover = untilContrast(mix(head, headAway, 0.12), headText, headAway);

  // Active tab pill.  Checked as written out (#rrggbb) too: rounding both colors can take a 4.51 pair under 4.5.
  const tabActiveBg = mode === 'dark' ? mix(base, WHITE, 0.82) : t.panel;
  const tabActiveText = untilAll(mix(base, BLACK, 0.45), BLACK, (c) => contrast(c, tabActiveBg) >= 4.5 && contrast(rounded(c), rounded(tabActiveBg)) >= 4.5);

  // --accent-soft: the team color's tint under selected rows and focused menu items, which also hold --muted text.
  // A very light team color in the dark theme makes that tint light enough to take --muted under 4.5:1, so the tint
  // is made fainter (never stronger) until --muted reads on it over every surface.  The presets keep 0.16 / 0.11.
  const softBase = mode === 'dark' ? 0.16 : 0.11;
  let softA = softBase;
  const mutedOk = (a: number) => surfaces.every((s) => contrast(t.muted, over(rounded(accent), a, s)) >= 4.5);
  while (softA > 0.06 && !mutedOk(softA)) softA = Math.round((softA - 0.01) * 100) / 100;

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
    '--accent-soft': rgba(accent, softA),
    '--accent-text': toHex(accentText),
    '--btn-primary-bg': toHex(btn),
    '--btn-primary-hover': toHex(btnHover),
    '--btn-primary-text': toHex(headText),
    '--info': toHex(accent),
    '--info-soft': rgba(accent, mode === 'dark' ? 0.14 : 0.1),
    '--grid-line': rgba(accent, mode === 'dark' ? 0.07 : 0.08),
    '--grid-line-strong': rgba(accent, mode === 'dark' ? 0.18 : 0.22),
    '--bg-glow': rgba(base, mode === 'dark' ? 0.2 : 0.08),
    '--iris': toHex(head),
    '--iris-light': toHex(mode === 'dark' ? accent : mix(base, WHITE, 0.45)),
    '--iris-deep': toHex(strip),
  };
}

/** CSS variables for a team color in one app theme (lib/appearance.ts sets them on <html>). */
export function accentVariables(hex: string, theme: ThemeName): Record<string, string> {
  return accentVariablesOn(hex, THEME[theme], theme);
}

/**
 * The team color for an exported image: the same keys as accentVariablesOn() on that export theme's surfaces
 * (including --info, which palette() reads), plus three export-only tokens:
 *   --export-accent-fill       badges and header rules: the team color moved away from its text until it is at least
 *                              3:1 against --bg and --panel and its text reads at 4.5:1; when both cannot hold on
 *                              that side, the other text color and direction are used
 *   --export-accent-fill-text  the text on that fill
 *   --export-accent-line       at least 3:1 against --bg, --panel, and --field-bg
 * An empty or invalid hex gives {}, so the default (Iris) tables of lib/exportTokens.ts apply.
 */
export function exportAccent(hex: string | null | undefined, theme: ExportTheme): Record<string, string> {
  const base = parseHex(hex);
  if (!base) return {};
  const t = EXPORT_SURFACES[theme];
  const mode = exportMode(theme);
  const out = accentVariablesOn(hex as string, t, mode);

  // Fill: first the text color that reads better on the team color, then the other one.  Checked on the rounded
  // #rrggbb color that is written out, so rounding never drops a pair under its ratio.
  const backs = [t.bg, t.panel];
  const fillOk = (text: Rgb) => (c: Rgb) => {
    const r = rounded(c);
    return contrast(r, text) >= 4.5 && backs.every((b) => contrast(r, b) >= 3);
  };
  const lightFirst = contrast(t.paper, base) >= contrast(t.ink, base);
  const sides: [Rgb, Rgb][] = lightFirst
    ? [
        [t.paper, BLACK],
        [t.ink, WHITE],
      ]
    : [
        [t.ink, WHITE],
        [t.paper, BLACK],
      ];
  let fill: Rgb | null = null;
  let fillText = sides[0][0];
  for (const [text, away] of sides) {
    const c = untilAll(base, away, fillOk(text));
    if (fillOk(text)(c)) {
      fill = c;
      fillText = text;
      break;
    }
  }
  // Unreachable with the export surfaces (one side always holds); kept so a bad table never gives a broken pair.
  if (!fill) fill = untilContrast(base, fillText, sides[0][1]);

  // Line: away from the background until it reads on every surface a line is drawn on.
  const lineBacks = [t.bg, t.panel, EXPORT_FIELD_BG[theme]];
  const line = untilAll(base, mode === 'dark' ? WHITE : BLACK, (c) => lineBacks.every((b) => contrast(rounded(c), b) >= 3));

  out['--export-accent-fill'] = toHex(fill);
  out['--export-accent-fill-text'] = toHex(fillText);
  out['--export-accent-line'] = toHex(line);
  return out;
}
