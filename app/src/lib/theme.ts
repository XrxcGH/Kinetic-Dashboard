// Light / dark theme ("ink" = dark, default; "paper" = light).  Colors are CSS variables in styles/brand.css;
// canvas-drawn widgets (graphs, field) read them with cssVar() so they follow the theme too.
import { create } from 'zustand';
import { overlayHeightFor } from '@shared/titlebar';
import { isElectron, native } from './ipc';
import { useUiScale } from './uiScale';

export type ThemeName = 'dark' | 'light';

const THEME_KEY = 'kinetic.theme';

function initial(): ThemeName {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* ignore */
  }
  return 'dark';
}

// ------------------------------------------------------------------------------------------------ series colors

/**
 * Graph, field, and recording line colors, one set per theme (Kinetic hues: lavender, teal, rose, lime, orchid,
 * periwinkle, apricot, sand; no sky blue).  Plain #rrggbb strings, because canvas strokes, uPlot, and
 * <input type="color"> cannot take var().  Every color reaches at least 3:1 (WCAG 1.4.11, graphical objects) on
 * every surface a line is drawn on in its theme: --bg, --bg-2, --panel, --panel-2, --field-bg, and --field-tile.
 *   ink   lowest 5.87 (rose on --panel-2)
 *   paper lowest 3.86 (teal on --field-tile #e4daf1); 4.26 or more on --panel
 * Keep the two lists in the same order: index i is the same hue in both themes.
 */
export const SERIES_COLORS_INK: readonly string[] = ['#b99cf5', '#4fc8bd', '#f2799c', '#b5d65e', '#e693d8', '#8fa3f5', '#efab5f', '#d9c49c'];
export const SERIES_COLORS_PAPER: readonly string[] = ['#6a45c4', '#0f7a70', '#b8325f', '#5f7414', '#a0388f', '#3f55c0', '#a3540e', '#7a6540'];

/**
 * The series colors of the CURRENT theme.  The array is updated in place when the theme changes (before React
 * re-renders), so `SERIES_COLORS[i % SERIES_COLORS.length]` read at draw or render time always matches the theme.
 * Prefer seriesColor(i).  CSS can use var(--series-1) … var(--series-8), which follow the theme without a re-render.
 */
export const SERIES_COLORS: string[] = [...SERIES_COLORS_INK];

/** The series colors of the current (or the given) theme. */
export function seriesColors(theme?: ThemeName): readonly string[] {
  if (theme) return theme === 'light' ? SERIES_COLORS_PAPER : SERIES_COLORS_INK;
  return SERIES_COLORS;
}

/** Series color i of the current theme (wraps around), as #rrggbb. */
export function seriesColor(i: number): string {
  const n = SERIES_COLORS.length;
  return SERIES_COLORS[((Math.trunc(i) % n) + n) % n];
}

function syncSeries(t: ThemeName) {
  const set = seriesColors(t);
  for (let i = 0; i < set.length; i++) SERIES_COLORS[i] = set[i];
}

// ------------------------------------------------------------------------------------------------ apply

/** Sets the theme on <html> (data-theme, color-scheme, --series-N) and the series colors.  Idempotent. */
export function applyTheme(t: ThemeName) {
  syncSeries(t);
  const root = document.documentElement;
  root.dataset.theme = t;
  root.style.colorScheme = t;
  SERIES_COLORS.forEach((c, i) => root.style.setProperty(`--series-${i + 1}`, c));
}

/**
 * Mirrors the theme into the desktop app's settings file, so the Electron main process can paint the window in the
 * right color before the page loads (no dark flash for paper users).  Does nothing in a plain browser.
 */
function mirrorToNative(t: ThemeName) {
  if (!isElectron) return;
  try {
    native.app.setSettings({ theme: t }).catch(() => {
      /* a convenience only */
    });
  } catch {
    /* ignore */
  }
}

/** The saved theme's derived title bar of a mode (null: the Iris default); registered by lib/appearance.ts. */
type TitleBarColorsGetter = (mode: ThemeName) => { bg: string; text: string; dim: string } | null;
let titleBarColorsGetter: TitleBarColorsGetter | null = null;

/** lib/appearance.ts registers the theme's title bar colors here (it imports this module, so not the other way). */
export function registerTitleBarColors(getter: TitleBarColorsGetter | null) {
  titleBarColorsGetter = getter;
}

/**
 * Tells the Electron main process the title bar's mode, overlay height (DIPs, from the UI scale), and the theme's
 * derived bar colors (omitted for the default, when main uses TITLEBAR_COLORS), so the native window
 * buttons match the bar.  Called on every mode and theme change and by the title bar on mount
 * and on every UI scale change.  Resolves (never rejects) after main applied it; does nothing in a plain browser.
 */
export function syncTitleBarOverlay(): Promise<void> {
  if (!isElectron) return Promise.resolve();
  try {
    const theme = useTheme.getState().theme;
    const height = overlayHeightFor(useUiScale.getState().scale);
    const colors = titleBarColorsGetter?.(theme) ?? null;
    return native.window.setTitleBar(colors ? { theme, height, colors } : { theme, height }).catch(() => {
      /* an older main process, or no window yet */
    });
  } catch {
    return Promise.resolve();
  }
}

export const useTheme = create<{ theme: ThemeName; setTheme(t: ThemeName): void; toggle(): void }>((set, get) => ({
  theme: initial(),
  setTheme(t) {
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      /* ignore */
    }
    // Apply before the store notifies React, so components that redraw on the theme change already read the new
    // CSS variables and series colors.
    applyTheme(t);
    mirrorToNative(t);
    set({ theme: t });
    void syncTitleBarOverlay();
  },
  toggle() {
    get().setTheme(get().theme === 'dark' ? 'light' : 'dark');
  },
}));

applyTheme(useTheme.getState().theme);
// Users who chose a theme before it was mirrored: copy it once at start-up (only when the file differs), so the next
// launch opens without a flash.
if (isElectron) {
  native.app
    .getSettings()
    .then((s) => {
      const t = useTheme.getState().theme;
      if (s?.theme !== t) mirrorToNative(t);
    })
    .catch(() => {
      /* ignore */
    });
}

/** The variables read so far by the drawing that runs now (withCssVars), else null. */
let drawVars: Map<string, string> | null = null;

/** Reads a CSS variable from :root, e.g. cssVar('--accent').  Call it when drawing (themes can change). */
export function cssVar(name: string): string {
  let v = drawVars?.get(name);
  if (v === undefined) {
    v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    drawVars?.set(name, v);
  }
  return v;
}

/**
 * Runs one drawing in which cssVar() reads each variable only once: a field frame asks for the font of every label.
 * Nothing is kept afterwards, so the next frame sees a new theme.
 */
export function withCssVars<T>(draw: () => T): T {
  if (drawVars) return draw();
  drawVars = new Map();
  try {
    return draw();
  } finally {
    drawVars = null;
  }
}
