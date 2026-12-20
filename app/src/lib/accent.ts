// Theme colors for exported images (THEME-SPEC section 2.9): the export themes (Ink, Paper, Print), the token table of
// an export theme for a theme's colors (exportThemeTokens, read by lib/exportPalette.ts), and the three export-only
// accent tokens (exportAccent).  Pure: the runtime imports are the shared color math, the theme engine, the theme
// model, and the export tables, so `node --test` loads it (tests/export-contrast.test.mjs and the sheet tests).
// On screen, the theme engine (./themeEngine.ts) derives every token and lib/appearance.ts applies it.
import { BLACK, WHITE, contrast, parseHex, toHex, untilAll, untilContrast, type Rgb } from '../../shared/colorMath.ts';
import { EXPORT_TOKENS } from './exportTokens.ts';
import { deriveTheme, type ThemeInput } from './themeEngine.ts';
import { fromLegacyAccent, IRIS_HEX, normalizeHex, resolveThemeColors, type ResolvedThemeColors } from './themeModel.ts';
import { GROUNDWORK_INKS } from './themeTokens.ts';
import type { ThemeName } from './theme';

/** Exported image themes: 'ink' (dark), 'paper' (light), and 'print' (white).  The ids predate the Dark and Light names. */
export type ExportTheme = 'ink' | 'paper' | 'print';
export const EXPORT_THEMES: readonly ExportTheme[] = ['ink', 'paper', 'print'];

/** The app mode whose rules an export theme follows (dark or light derivation). */
export function exportMode(theme: ExportTheme): ThemeName {
  return theme === 'ink' ? 'dark' : 'light';
}

/**
 * The theme colors an export draws with: the resolved theme (Settings), a primary and accent pair, or (legacy and
 * tests) one hex string, which means resolveThemeColors(fromLegacyAccent(hex)) (the old team color).  '' or null is
 * the default (Groundwork), and so is a resolved theme whose isDefault is set.  A bare pair is always derived (Iris /
 * Iris is Iris Ink).
 */
export type ExportColors = ResolvedThemeColors | ThemeInput | string | null | undefined;

/** The pair an export derives from, or null for the default (Groundwork: the EXPORT_TOKENS tables as they are). */
export function exportInput(colors: ExportColors): ThemeInput | null {
  if (typeof colors === 'string') {
    const r = resolveThemeColors(fromLegacyAccent(colors));
    return r.isDefault ? null : { primary: r.primary, accent: r.accent };
  }
  if (!colors || typeof colors !== 'object') return null;
  if ((colors as Partial<ResolvedThemeColors>).isDefault === true) return null;
  return { primary: normalizeHex(colors.primary) || IRIS_HEX, accent: normalizeHex(colors.accent) || IRIS_HEX };
}

/** The surfaces and inks of an export table that the export accent tokens must read on. */
export interface ExportSurfaces {
  bg: Rgb;
  panel: Rgb;
  fieldBg: Rgb;
  paper: Rgb;
  ink: Rgb;
}

/** The Groundwork inks of each mode (brand.css --card-head-text Paper, and --text / --accent-text Graphite). */
const DEFAULT_INKS: Record<ThemeName, { paper: Rgb; ink: Rgb }> = {
  dark: { paper: parseHex(GROUNDWORK_INKS.dark.paper) as Rgb, ink: parseHex(GROUNDWORK_INKS.dark.ink) as Rgb },
  light: { paper: parseHex(GROUNDWORK_INKS.light.paper) as Rgb, ink: parseHex(GROUNDWORK_INKS.light.ink) as Rgb },
};

/** A color as it is written out (#rrggbb, whole channels). */
const rounded = (c: Rgb): Rgb => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];

/**
 * The three export-only tokens for an accent on an export table's surfaces (`s`; the default Groundwork table of the
 * theme when omitted):
 *   --export-accent-fill       badges and header rules: the accent moved away from its text until it is at least 3:1
 *                              against --bg and --panel and its text reads at 4.5:1; when both cannot hold on that side,
 *                              the other text color and direction are used
 *   --export-accent-fill-text  the text on that fill
 *   --export-accent-line       at least 3:1 against --bg, --panel, and --field-bg
 * An empty or invalid hex gives {}.  exportAccent(Iris, theme) gives the values in EXPORT_TOKENS (a test checks).
 */
export function exportAccent(hex: string | null | undefined, theme: ExportTheme, s?: ExportSurfaces): Record<string, string> {
  const base = parseHex(hex);
  if (!base) return {};
  const mode = exportMode(theme);
  const t = s ?? exportSurfacesOf(EXPORT_TOKENS[theme], DEFAULT_INKS[mode]);

  // Fill: first the text color that reads better on the accent, then the other one.  Checked on the rounded #rrggbb
  // color that is written out, so rounding never drops a pair under its ratio.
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
  const lineBacks = [t.bg, t.panel, t.fieldBg];
  const line = untilAll(base, mode === 'dark' ? WHITE : BLACK, (c) => lineBacks.every((b) => contrast(rounded(c), b) >= 3));

  return {
    '--export-accent-fill': toHex(fill),
    '--export-accent-fill-text': toHex(fillText),
    '--export-accent-line': toHex(line),
  };
}

function exportSurfacesOf(tokens: Readonly<Record<string, string>>, inks: { paper: Rgb; ink: Rgb }): ExportSurfaces {
  const c = (k: string) => parseHex(tokens[k]) as Rgb;
  return { bg: c('--bg'), panel: c('--panel'), fieldBg: c('--field-bg'), paper: inks.paper, ink: inks.ink };
}

export interface ExportThemeTokens {
  /** Every color (and --radius-sm) token of the export. */
  tokens: Record<string, string>;
  /** The primary and accent derived from, lowercase #rrggbb, or '' for the default (Groundwork) tables. */
  primary: string;
  accent: string;
}

/**
 * The token table of one export theme for a theme's colors.  The default (Groundwork, '' or null) gives the
 * EXPORT_TOKENS table unchanged, so default exports are byte-identical.  Otherwise the theme engine's derivation of
 * the export's mode (Print: the light mode on the PRINT_SURFACES, white staying white) is laid over that table, then
 * the three export accent tokens of the chosen accent on the derived surfaces.
 */
export function exportThemeTokens(theme: ExportTheme, colors?: ExportColors): ExportThemeTokens {
  const input = exportInput(colors);
  if (!input) return { tokens: { ...EXPORT_TOKENS[theme] }, primary: '', accent: '' };
  const d = deriveTheme(input, exportMode(theme), theme === 'print' ? 'print' : 'screen');
  const tokens: Record<string, string> = { ...EXPORT_TOKENS[theme], ...d.vars };
  const inks = { paper: parseHex(d.inks.paper) as Rgb, ink: parseHex(d.inks.ink) as Rgb };
  Object.assign(tokens, exportAccent(input.accent, theme, exportSurfacesOf(tokens, inks)));
  return { tokens, primary: input.primary, accent: input.accent };
}

/** The surfaces and inks the export accent tokens of a theme read on (the derived table's --bg, --panel, --field-bg). */
export function exportSurfaces(theme: ExportTheme, colors?: ExportColors): ExportSurfaces {
  const input = exportInput(colors);
  if (!input) return exportSurfacesOf(EXPORT_TOKENS[theme], DEFAULT_INKS[exportMode(theme)]);
  const d = deriveTheme(input, exportMode(theme), theme === 'print' ? 'print' : 'screen');
  return exportSurfacesOf({ ...EXPORT_TOKENS[theme], ...d.vars }, { paper: parseHex(d.inks.paper) as Rgb, ink: parseHex(d.inks.ink) as Rgb });
}
