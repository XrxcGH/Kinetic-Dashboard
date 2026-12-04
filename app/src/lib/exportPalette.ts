// Colors of an exported image: the fixed table of the export theme (./exportTokens.ts), or, for a theme other than the
// default, the theme engine's derivation laid over it with the chosen accent's export tokens on top (./accent.ts
// exportThemeTokens; THEME-SPEC section 2.9).  Never reads the document's styles, so an export looks the same whatever
// the app mode, theme preview, or corner radius on screen.  Drawing code resolves each CSS variable name with `read`
// (resolveColorWith(read, …) for topic colors) and uses `P` where it takes a Palette.
import { exportThemeTokens, type ExportColors, type ExportTheme } from './accent';
import { paletteFrom, type Palette, type TokenReader } from './canvas';
import { EXPORT_SERIES } from './exportTokens';

export interface ExportPalette {
  theme: ExportTheme;
  /** A token's value in this export ('' when the table has no such token). */
  read: TokenReader;
  /** The Palette that screen drawing code takes, built from `read`. */
  P: Palette;
  /** Graph-line colors of this export theme (they never follow the theme). */
  series: readonly string[];
  /** The primary used, as lowercase #rrggbb, or '' for the default (Iris) tables. */
  primary: string;
  /** The accent used, as lowercase #rrggbb, or '' for the default (Iris) tables. */
  accent: string;
}

/**
 * The palette of one export theme.  `colors` is the resolved theme (exportThemeColors() in
 * components/export/exportOptions.ts), a { primary, accent } pair, or a legacy team-color hex string; '' and null
 * (and Iris / Iris) keep the default tables, the same rule lib/appearance.ts uses on screen.
 */
export function exportPalette(theme: ExportTheme, colors?: ExportColors): ExportPalette {
  const { tokens, primary, accent } = exportThemeTokens(theme, colors);
  const read: TokenReader = (name) => tokens[name] ?? '';
  const series = EXPORT_SERIES[theme];
  return { theme, read, P: paletteFrom(read, series), series, primary, accent };
}
