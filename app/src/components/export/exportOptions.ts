// Export options per adapter, saved in localStorage as kinetic.export.<adapter id> (theme, scale, the adapter's own
// options, and whether the dialog was confirmed once), plus the two values every export shares with the app: the team
// line (app setting `teamIdentity`, edited in Settings > Network and in the export dialog) and the theme colors (app
// setting `themeColors`, with the old `accentColor` mapped at read time; Iris is the default).  There is no second
// copy of either.  Exports follow the saved theme, never a picker's drag preview.
import { useCallback, useState } from 'react';
import type { ExportTheme } from '../../lib/accent';
import { peekAppSetting } from '../../lib/appSettings';
import { peekSavedThemeColors, useSavedThemeColors } from '../../lib/themeColors';
import type { ResolvedThemeColors } from '../../lib/themeModel';
import type { ExportScale } from '../../lib/pngBytes';
import { readJSON, writeJSON } from '../../lib/storage';
import { normalizeTeamIdentity, teamLine, TEAM_IDENTITY_KEY } from '../../lib/teamIdentity';
import type { SheetAdapter, StoredExportOptions } from './types';

export const EXPORT_THEME_CHOICES: { value: ExportTheme; label: string; title: string }[] = [
  { value: 'ink', label: 'Dark', title: 'Dark background' },
  { value: 'paper', label: 'Light', title: 'Light background' },
  { value: 'print', label: 'Print', title: 'White, for printing' },
];
export const EXPORT_SCALES: ExportScale[] = [1, 2, 3];
export const DEFAULT_EXPORT_THEME: ExportTheme = 'print';
export const DEFAULT_EXPORT_SCALE: ExportScale = 2;

export const exportOptionsKey = (id: string) => `kinetic.export.${id}`;

const isTheme = (v: unknown): v is ExportTheme => v === 'ink' || v === 'paper' || v === 'print';
const isScale = (v: unknown): v is ExportScale => v === 1 || v === 2 || v === 3;

/** The adapter's defaults with every stored value of the same type laid on top (unknown and mistyped keys dropped). */
function mergeOpts<O>(defaults: O, stored: unknown): O {
  const out = { ...defaults } as Record<string, unknown>;
  if (stored && typeof stored === 'object') {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
      if (Object.prototype.hasOwnProperty.call(out, k) && typeof v === typeof out[k] && v !== null) out[k] = v;
    }
  }
  return out as O;
}

/** The saved options of an adapter, normalized (missing or damaged values fall back to the defaults). */
export function readExportOptions<O>(adapter: SheetAdapter<O>): StoredExportOptions<O> {
  const raw = readJSON<Partial<StoredExportOptions<unknown>> | null>(exportOptionsKey(adapter.id), null);
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    theme: isTheme(r.theme) ? r.theme : DEFAULT_EXPORT_THEME,
    scale: isScale(r.scale) ? r.scale : DEFAULT_EXPORT_SCALE,
    opts: mergeOpts(adapter.defaults, r.opts),
    configured: r.configured === true,
  };
}

export function writeExportOptions<O>(adapter: SheetAdapter<O>, value: StoredExportOptions<O>): void {
  writeJSON(exportOptionsKey(adapter.id), value);
}

/**
 * The saved options of an adapter as React state, read when the component mounts (the dialog mounts each time it
 * opens); every change is saved at once.
 */
export function useExportOptions<O>(adapter: SheetAdapter<O>): [StoredExportOptions<O>, (patch: Partial<StoredExportOptions<O>>) => void] {
  const [value, setValue] = useState(() => readExportOptions(adapter));
  const update = useCallback(
    (patch: Partial<StoredExportOptions<O>>) => {
      setValue((cur) => {
        const next = { ...cur, ...patch };
        writeExportOptions(adapter, next);
        return next;
      });
    },
    [adapter],
  );
  return [value, update];
}

/** The theme colors for exports right now (the saved `themeColors` setting, resolved; isDefault for Iris). */
export function exportThemeColors(): ResolvedThemeColors {
  return peekSavedThemeColors();
}

/** The theme colors for exports, as React state. */
export function useExportThemeColors(): ResolvedThemeColors {
  return useSavedThemeColors();
}

/** "Team 12345 Robo Rangers", "Team 12345", "Robo Rangers", or '' (the `teamIdentity` app setting). */
export function exportTeamLine(): string {
  return teamLine(normalizeTeamIdentity(peekAppSetting(TEAM_IDENTITY_KEY)));
}
