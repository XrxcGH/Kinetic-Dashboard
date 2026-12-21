// The theme colors in the app (THEME-SPEC section 2.6): the `themeColors` setting as React state (with the legacy
// `accentColor` mapped at read time), the live preview a color picker drives while it is dragged, writing the theme
// into the document (<style id="kinetic-theme"> and <html data-theme-colors>), the short fade of a committed change,
// and the first-paint colors for the next launch (`themePaint`).  lib/appearance.ts keeps the document in step; the
// Settings Theme card and the title bar read the hooks here.  The color math is pure: ./themeModel.ts and
// ./themeEngine.ts.
import { create } from 'zustand';
import { loadAppSettings, peekAppSetting, setAppSetting, useAppSetting } from './appSettings';
import { IRIS_REF } from './themeTokens';
import { deriveTheme, isDefaultInput, themeColorsAttr, themeCss, themeInputOf, type DerivedTheme, type ThemeInput, type ThemeMode } from './themeEngine';
import {
  DEFAULT_RESOLVED_THEME,
  LEGACY_ACCENT_KEY,
  PRE_RELEASE_NOTICE_KEY,
  THEME_COLORS_KEY,
  normalizeThemeColors,
  preReleaseGraphite,
  resolveThemeColors,
  type ResolvedThemeColors,
  type ThemeColorsSetting,
} from './themeModel';

export { THEME_COLORS_KEY } from './themeModel';

// ------------------------------------------------------------------------------------------------ the setting

/** [the normalized `themeColors` setting (legacy `accentColor` mapped), a setter that writes `themeColors`]. */
export function useThemeColorsSetting(): [ThemeColorsSetting, (next: ThemeColorsSetting) => void] {
  const [raw] = useAppSetting<unknown>(THEME_COLORS_KEY, undefined);
  const [legacy] = useAppSetting<unknown>(LEGACY_ACCENT_KEY, '');
  return [normalizeThemeColors(raw, legacy), (next) => void setAppSetting(THEME_COLORS_KEY, normalizeThemeColors(next))];
}

/** The saved theme, resolved, without React (before the settings file loads: the localStorage copy). */
export function peekSavedThemeColors(): ResolvedThemeColors {
  return resolveThemeColors(normalizeThemeColors(peekAppSetting(THEME_COLORS_KEY), peekAppSetting(LEGACY_ACCENT_KEY)));
}

// ------------------------------------------------------------------------------------------------ live preview

const usePreview = create<{ input: ThemeInput | null }>(() => ({ input: null }));

/**
 * Shows `input` instead of the saved theme while a picker is dragged (no setting is written); null ends the preview.
 * The setting is written on commit only (commitThemeColors).
 */
export function previewThemeColors(input: ThemeInput | null): void {
  const cur = usePreview.getState().input;
  if (cur === input || (cur && input && cur.primary === input.primary && cur.accent === input.accent)) return;
  usePreview.setState({ input: input ? { primary: input.primary, accent: input.accent } : null });
}

/** True while a preview is showing (a picker drag). */
export function isPreviewingTheme(): boolean {
  return usePreview.getState().input != null;
}

/** A preview pair as a resolved theme (named "Custom"). */
function previewResolved(input: ThemeInput): ResolvedThemeColors {
  return resolveThemeColors({ preset: 'custom', primary: input.primary, accent: input.accent, linkAccent: false, from: 'iris' });
}

/** The theme on screen: the preview while one shows, else the saved setting. */
export function useResolvedThemeColors(): ResolvedThemeColors {
  const [setting] = useThemeColorsSetting();
  const preview = usePreview((s) => s.input);
  return preview ? previewResolved(preview) : resolveThemeColors(setting);
}

/** The saved theme only (no preview): what exports, the title bar overlay, and the first paint follow. */
export function useSavedThemeColors(): ResolvedThemeColors {
  const [setting] = useThemeColorsSetting();
  return resolveThemeColors(setting);
}

/** The theme on screen right now, without React (the preview while one shows). */
export function peekResolvedThemeColors(): ResolvedThemeColors {
  const preview = usePreview.getState().input;
  return preview ? previewResolved(preview) : peekSavedThemeColors();
}

/** The tokens of a resolved theme in one mode (the Iris default: the brand.css values; Graphite: its fixed values). */
export function derivedFor(resolved: ResolvedThemeColors, mode: ThemeMode): DerivedTheme {
  return deriveTheme(themeInputOf(resolved) ?? { primary: IRIS_REF, accent: IRIS_REF }, mode);
}

/**
 * The one settings rewrite at start-up (lib/themeModel.ts preReleaseGraphite): a test build before 1.9.12 saved its
 * Groundwork default as 'iris' and wrote `groundworkNotice`.  Its 'iris' becomes 'graphite' (the same look), and the old
 * flag is removed, so a later choice of Iris stays Iris.  Waits for the settings file.
 */
export async function migrateThemeColors(): Promise<void> {
  await loadAppSettings();
  const notice = peekAppSetting(PRE_RELEASE_NOTICE_KEY);
  if (notice === undefined) return;
  const raw = peekAppSetting(THEME_COLORS_KEY);
  if (preReleaseGraphite(raw, notice)) {
    const next = { ...normalizeThemeColors(raw), preset: 'graphite' as const };
    void setAppSetting(THEME_COLORS_KEY, next);
    applyThemeToDocument(themeInputOf(resolveThemeColors(next)));
  }
  void setAppSetting(PRE_RELEASE_NOTICE_KEY, undefined);
}

// ------------------------------------------------------------------------------------------------ the document

export const THEME_STYLE_ID = 'kinetic-theme';
const ATTR = 'data-theme-colors';
let appliedKey: string | null = null;

/**
 * Writes a theme into the document: one <style id="kinetic-theme"> with both mode blocks and <html
 * data-theme-colors="<primary>-<accent>">.  The default (null, or Iris / Iris) removes both, so brand.css applies as
 * is.  Graphite (GRAPHITE_INPUT) sets data-theme-colors="graphite" only: its blocks are in brand.css.  Idempotent.  The
 * attribute changes last, so the style-version watcher (lib/canvas.ts) sees the new values.
 */
export function applyThemeToDocument(input: ThemeInput | null): void {
  if (typeof document === 'undefined') return;
  const key = !input || isDefaultInput(input) ? '' : themeColorsAttr(input);
  if (key === appliedKey) return;
  appliedKey = key;
  const root = document.documentElement;
  let style = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!key) {
    style?.remove();
    root.removeAttribute(ATTR);
    return;
  }
  const css = input ? themeCss(input) : '';
  if (!css) style?.remove();
  else {
    if (!style) {
      style = document.createElement('style');
      style.id = THEME_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }
  root.setAttribute(ATTR, key);
}

// ------------------------------------------------------------------------------------------------ fade and commit

type AuditGlobal = typeof globalThis & { __kineticAudit?: unknown };
type TransitionDocument = Document & { startViewTransition?: (cb: () => void) => unknown };

function reducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Runs `fn` (which changes the theme) inside a view transition, so the window fades between the old and the new
 * colors (::view-transition rules in styles/theme.css, --dur-slow).  Runs it directly under reduced motion, without
 * startViewTransition, during a picker drag, and in the UI audit.
 */
export function applyThemeWithFade(fn: () => void): void {
  const doc = typeof document !== 'undefined' ? (document as TransitionDocument) : null;
  if (!doc || typeof doc.startViewTransition !== 'function' || reducedMotion() || isPreviewingTheme() || (globalThis as AuditGlobal).__kineticAudit) {
    fn();
    return;
  }
  try {
    doc.startViewTransition(fn);
  } catch {
    fn();
  }
}

/**
 * Saves a new `themeColors` setting (Settings: a preset click, a picker commit, Revert, Undo), ends any preview, and
 * applies it to the document at once (inside the fade unless `fade` is false or a preview is showing), so the view
 * transition captures the new colors.  The setting goes out through the app settings' batched write.
 */
export function commitThemeColors(next: ThemeColorsSetting, opts: { fade?: boolean } = {}): void {
  const setting = normalizeThemeColors(next);
  const run = () => {
    void setAppSetting(THEME_COLORS_KEY, setting);
    const r = resolveThemeColors(setting);
    applyThemeToDocument(themeInputOf(r));
    usePreview.setState({ input: null });
  };
  // After a drag the window already shows the new colors (the preview), so applyThemeWithFade runs it directly.
  if (opts.fade === false) run();
  else applyThemeWithFade(run);
}

// ------------------------------------------------------------------------------------------------ first paint

export const THEME_PAINT_KEY = 'kinetic.themePaint';
export const THEME_PAINT_SETTING = 'themePaint';
const PRE_PAINT_STYLE_ID = 'kinetic-prepaint-theme';

/** { dark: { bg, bar }, light: { bg, bar } } of a theme (--bg and --titlebar-bg), or null for the default. */
export function themePaintOf(resolved: ResolvedThemeColors): { dark: { bg: string; bar: string }; light: { bg: string; bar: string } } | null {
  if (resolved.isDefault) return null;
  const one = (mode: ThemeMode) => {
    const v = derivedFor(resolved, mode).vars;
    return { bg: v['--bg'], bar: v['--titlebar-bg'] };
  };
  return { dark: one('dark'), light: one('light') };
}

/**
 * Saves the first-paint colors of the saved theme for the next launch: localStorage kinetic.themePaint (index.html's
 * pre-paint script) and `themePaint` in the settings file (electron/main.ts: the window background and the first
 * caption overlay color); both are removed for the default.  Also updates the pre-paint <style> of this page, if
 * index.html wrote one.  Waits for the settings file, so a theme that is still loading is never taken for the default.
 */
export async function syncThemePaint(): Promise<void> {
  await loadAppSettings();
  const paint = themePaintOf(peekSavedThemeColors());
  const json = paint ? JSON.stringify(paint) : '';
  try {
    if ((localStorage.getItem(THEME_PAINT_KEY) ?? '') !== json) {
      if (json) localStorage.setItem(THEME_PAINT_KEY, json);
      else localStorage.removeItem(THEME_PAINT_KEY);
    }
  } catch {
    /* ignore */
  }
  const saved = peekAppSetting<unknown>(THEME_PAINT_SETTING);
  if (JSON.stringify(saved ?? null) !== JSON.stringify(paint)) void setAppSetting(THEME_PAINT_SETTING, paint);
  // index.html's pre-paint style of this page follows too (the <html> background under the app)
  if (typeof document === 'undefined') return;
  let pre = document.getElementById(PRE_PAINT_STYLE_ID);
  if (!paint) {
    pre?.remove();
    return;
  }
  if (!pre) {
    pre = document.createElement('style');
    pre.id = PRE_PAINT_STYLE_ID;
    document.head.appendChild(pre);
  }
  pre.textContent = prePaintCss(paint);
}

/** The pre-paint rules of index.html for a theme: the window color and the 40 px title bar strip of each mode. */
export function prePaintCss(p: { dark: { bg: string; bar: string }; light: { bg: string; bar: string } }): string {
  return (
    `html{background-color:${p.dark.bg};background-image:linear-gradient(${p.dark.bar},${p.dark.bar});}` +
    `html[data-theme='light']{background-color:${p.light.bg};background-image:linear-gradient(${p.light.bar},${p.light.bar});}`
  );
}

// ------------------------------------------------------------------------------------------------ title bar overlay

/** The title bar of the saved theme in a mode, for the Electron caption overlay (null: the Iris default). */
export function overlayColorsFor(mode: ThemeMode): { bg: string; text: string; dim: string } | null {
  const r = peekSavedThemeColors();
  if (r.isDefault) return null;
  const t = derivedFor(r, mode).titleBar;
  return { bg: t.bg, text: t.text, dim: t.dim };
}

export { DEFAULT_RESOLVED_THEME };
