// Colors of an exported image: the fixed table of the export theme (./exportTokens.ts) with the team color's derived
// tokens (./accent.ts exportAccent) on top.  Never reads the document's styles, so an export looks the same whatever
// the app theme, team color, or corner radius on screen.  Drawing code resolves each CSS variable name with `read`
// (resolveColorWith(read, …) for topic colors) and uses `P` where it takes a Palette.
import { parseHex, toHex } from '@shared/colorMath';
import { exportAccent, type ExportTheme } from './accent';
import { DEFAULT_ACCENT } from './accentPresets';
import { paletteFrom, type Palette, type TokenReader } from './canvas';
import { EXPORT_SERIES, EXPORT_TOKENS } from './exportTokens';

export interface ExportPalette {
  theme: ExportTheme;
  /** A token's value in this export ('' when the table has no such token). */
  read: TokenReader;
  /** The Palette that screen drawing code takes, built from `read`. */
  P: Palette;
  /** Graph-line colors of this export theme. */
  series: readonly string[];
  /** The team color used, as lowercase #rrggbb, or '' for the default (Iris) tables. */
  accent: string;
}

/**
 * The palette of one export theme.  `accentHex` is the `accentColor` app setting: '' (and anything that is not a
 * #rrggbb color, or the default Iris itself) keeps the default tables, the same rule lib/appearance.ts uses on screen.
 */
export function exportPalette(theme: ExportTheme, accentHex?: string | null): ExportPalette {
  const rgb = parseHex(accentHex);
  const accent = rgb && toHex(rgb) !== DEFAULT_ACCENT ? toHex(rgb) : '';
  const tokens: Record<string, string> = { ...EXPORT_TOKENS[theme], ...(accent ? exportAccent(accent, theme) : {}) };
  const read: TokenReader = (name) => tokens[name] ?? '';
  const series = EXPORT_SERIES[theme];
  return { theme, read, P: paletteFrom(read, series), series, accent };
}
