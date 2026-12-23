// Custom title bar: the pure helpers shared by the Electron main process (overlay colors and height, the frame choice,
// and key handling for the window and for robot web pages in <webview>s) and the renderer (shell/titlebar/*).
// No DOM, no React, and no Electron, so `node --test` can load it (TITLEBAR-SPEC sections 3, 5, 6, and 14).
import { contrast, mix, parseHex, toHex, type Rgb } from './colorMath.ts';

export type TitleBarTheme = 'dark' | 'light';
/** 'overlay' = Kinetic's own title bar with the Windows caption buttons over it; 'native' = the system frame. */
export type FrameMode = 'overlay' | 'native';

export interface TitleBarPalette {
  /** --titlebar-bg: the bar (opaque) */
  bg: string;
  /** --titlebar-text: labels, the center "Kinetic", and the native caption symbols */
  text: string;
  /** --titlebar-muted: the center context segments */
  muted: string;
  /** --titlebar-text-dim: the window is not focused (also the native caption symbols) */
  dim: string;
  /** --titlebar-hover: hovered or open menu button fill */
  hover: string;
}

/**
 * The title bar colors of each mode in the default theme (Iris): the one source of truth.  brand.css and index.html's
 * pre-paint style hold copies (CSS cannot import TS); a unit test asserts they match.  Text 17.69 / 13.39, muted
 * 12.31 / 9.14, and dim 7.92 / 5.39 on the bar (dark / light); text on the hover fill 14.67 / 11.33.  Graphite and the
 * derived themes send their own bar (themePaint and the overlay palette).
 */
export const TITLEBAR_COLORS: Record<TitleBarTheme, TitleBarPalette> = {
  dark: { bg: '#0d0914', text: '#f5f1fb', muted: '#d2c8e4', dim: '#aa9fc2', hover: '#241b36' },
  light: { bg: '#e7def3', text: '#1e1530', muted: '#3d3154', dim: '#5f5378', hover: '#d8cbea' },
};

function paletteOf(theme: unknown): TitleBarPalette {
  return theme === 'light' ? TITLEBAR_COLORS.light : TITLEBAR_COLORS.dark;
}

/** The title bar colors main needs for the caption overlay (the theme engine's derived bar, or TITLEBAR_COLORS). */
export type OverlayPalette = Pick<TitleBarPalette, 'bg' | 'text' | 'dim'>;

/**
 * Electron titleBarOverlay colors: the opaque bar color and the caption symbol color (dimmed while not focused).
 * `palette` is the derived title bar of a theme (THEME-SPEC 2.8); without it, TITLEBAR_COLORS of the mode (Iris).
 */
export function titleBarColors(theme: TitleBarTheme, focused: boolean, palette?: OverlayPalette | null): { color: string; symbolColor: string } {
  const p = palette ?? paletteOf(theme);
  return { color: p.bg, symbolColor: focused ? p.text : p.dim };
}

/** The Iris default (DEFAULT_ACCENT in src/lib/accentPresets.ts), used when the team color is not a valid hex. */
const FALLBACK_ACCENT = '#6b4a94';
/** Least contrast of the mark, the focus ring, and the open-menu underline against the bar and the hover fill. */
export const TITLEBAR_MARK_MIN_CONTRAST = 3;

/**
 * --titlebar-mark for an accent color: the accent itself when it has at least 3:1 against both --titlebar-bg and
 * --titlebar-hover; otherwise the accent mixed toward --titlebar-text in 10 % steps until both pass; otherwise
 * --titlebar-text.  The bar itself never takes the accent.  `palette` is the theme's derived title bar (the theme
 * engine, src/lib/themeEngine.ts); without it (or with a broken one), TITLEBAR_COLORS of the mode (Iris).
 */
export function titlebarAccent(accentHex: string, theme: TitleBarTheme, palette?: Pick<TitleBarPalette, 'bg' | 'text' | 'hover'> | null): string {
  const p = palette && parseHex(palette.bg) && parseHex(palette.text) && parseHex(palette.hover) ? palette : paletteOf(theme);
  const bg = parseHex(p.bg) as Rgb;
  const hover = parseHex(p.hover) as Rgb;
  const text = parseHex(p.text) as Rgb;
  const base = parseHex(accentHex) ?? (parseHex(FALLBACK_ACCENT) as Rgb);
  const ok = (c: Rgb) => contrast(c, bg) >= TITLEBAR_MARK_MIN_CONTRAST && contrast(c, hover) >= TITLEBAR_MARK_MIN_CONTRAST;
  for (let i = 0; i <= 10; i++) {
    const c = i === 0 ? base : mix(base, text, i / 10);
    // compare the color as it will be written (#rrggbb), not the unrounded mix
    const written = parseHex(toHex(c)) as Rgb;
    if (ok(written)) return toHex(written);
  }
  return p.text;
}

/** Smallest and largest overlay height (DIPs).  38 keeps every 28 px control 6 DIP below the resize band at 90 %. */
export const OVERLAY_HEIGHT_MIN = 38;
export const OVERLAY_HEIGHT_MAX = 72;
/** The bar's CSS height at 100 % (and the fallback height). */
export const TITLEBAR_HEIGHT = 40;

/** Overlay height in DIPs for a UI scale (page zoom) z: clamp(round(40 × z), 38, 72); 40 when z is not a finite number. */
export function overlayHeightFor(z: number): number {
  if (typeof z !== 'number' || !Number.isFinite(z)) return TITLEBAR_HEIGHT;
  return clampHeight(TITLEBAR_HEIGHT * z);
}

function clampHeight(h: number): number {
  return Math.max(OVERLAY_HEIGHT_MIN, Math.min(OVERLAY_HEIGHT_MAX, Math.round(h)));
}

const HEX6 = /^#[0-9a-f]{6}$/i;
const isHex6 = (v: unknown): v is string => typeof v === 'string' && HEX6.test(v);

/**
 * Validates window.setTitleBar's argument from the renderer: null when the theme is not 'dark' or 'light' (the request
 * is refused); a height that is not a finite number becomes 40; a finite one is rounded and clamped to 38..72.
 * `colors` (the theme's derived bar: bg, text, dim) is kept only when all three are 6-digit hex colors (lowercased);
 * otherwise it is null and main uses TITLEBAR_COLORS.
 */
export function sanitizeTitleBarRequest(x: unknown): { theme: TitleBarTheme; height: number; colors: OverlayPalette | null } | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as { theme?: unknown; height?: unknown; colors?: unknown };
  if (o.theme !== 'dark' && o.theme !== 'light') return null;
  const h = typeof o.height === 'number' && Number.isFinite(o.height) ? clampHeight(o.height) : TITLEBAR_HEIGHT;
  const c = o.colors && typeof o.colors === 'object' ? (o.colors as { bg?: unknown; text?: unknown; dim?: unknown }) : null;
  const colors = c && isHex6(c.bg) && isHex6(c.text) && isHex6(c.dim) ? { bg: c.bg.toLowerCase(), text: c.text.toLowerCase(), dim: c.dim.toLowerCase() } : null;
  return { theme: o.theme, height: h, colors };
}

/** The first-paint colors of a theme (THEME-SPEC 2.8): --bg and --titlebar-bg of each mode. */
export type ThemePaint = Record<TitleBarTheme, { bg: string; bar: string }>;

/**
 * The `themePaint` value the renderer saves (localStorage kinetic.themePaint and the settings file), validated: every
 * color a 6-digit hex (lowercased), else null (the Iris defaults apply).  index.html's pre-paint script applies the
 * same rule inline.
 */
export function sanitizeThemePaint(x: unknown): ThemePaint | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const mode = (v: unknown) => {
    const m = v && typeof v === 'object' ? (v as { bg?: unknown; bar?: unknown }) : null;
    return m && isHex6(m.bg) && isHex6(m.bar) ? { bg: m.bg.toLowerCase(), bar: m.bar.toLowerCase() } : null;
  };
  const dark = mode(o.dark);
  const light = mode(o.light);
  return dark && light ? { dark, light } : null;
}

/**
 * Which frame the window gets.  Windows: the custom title bar ('overlay') unless the app setting titleBarStyle is
 * 'native' or a Windows high-contrast theme is on.  macOS and Linux: the native frame.  The window and Settings use
 * windowFrame (shared/macos.ts), which gives macOS Kinetic's own bar with the traffic lights and falls back to this.
 */
export function frameMode(platform: string, setting: unknown, highContrast: boolean): FrameMode {
  if (platform !== 'win32') return 'native';
  if (setting === 'native' || highContrast) return 'native';
  return 'overlay';
}

/** What the renderer does for a 'window.key' event (keys pressed inside a robot web page; 'esc': shared/escKey.ts). */
export type WindowKeyAction = 'esc' | 'menus' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'settings' | 'help';

/** The fields of Electron's before-input-event Input that guestKeyAction reads. */
export interface KeyInput {
  type: string; // 'keyDown' | 'keyUp' | ...
  key: string;
  code?: string;
  control?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  isAutoRepeat?: boolean;
}

/**
 * What main does with a key: toggle full screen, reload or toggle the developer tools of the HOST page (development
 * builds only), or send 'window.key' to the host renderer.  Main calls preventDefault only when this is not null.
 */
export type KeyAction =
  | { kind: 'fullScreen' }
  | { kind: 'reload' }
  | { kind: 'devTools' }
  | { kind: 'send'; action: WindowKeyAction };

/**
 * The key map of TITLEBAR-SPEC section 6.2 for the window (isGuest false) and for robot web pages in <webview>s
 * (isGuest true).  keyDown only.  In the host page, Alt, F10, zoom, Ctrl+comma, and F1 are the renderer's own (null
 * here).  Only bare F10 counts: Shift+F10 is the context-menu key, and Ctrl/Alt/Meta+F10 are left alone.  A held key's
 * auto-repeat only steps the zoom (a held F11 must not toggle full screen over and over).  Alt alone in a guest is
 * tracked separately with altTracker (shared/altKey.ts).
 */
export function guestKeyAction(input: KeyInput, opts: { isGuest: boolean; isPackaged: boolean }): KeyAction | null {
  if (!input || input.type !== 'keyDown') return null;
  const action = keyDownAction(input, opts);
  if (!action || !input.isAutoRepeat) return action;
  return action.kind === 'send' && (action.action === 'zoom-in' || action.action === 'zoom-out') ? action : null;
}

function keyDownAction(input: KeyInput, opts: { isGuest: boolean; isPackaged: boolean }): KeyAction | null {
  const ctrl = !!input.control;
  const shift = !!input.shift;
  const alt = !!input.alt;
  const meta = !!input.meta;
  const bare = !ctrl && !shift && !alt && !meta;
  const key = input.key ?? '';
  const code = input.code ?? '';
  const lower = key.length === 1 ? key.toLowerCase() : key;

  if (key === 'F11' && bare) return { kind: 'fullScreen' };

  if (!opts.isPackaged) {
    if ((key === 'F5' && bare) || (ctrl && !alt && !meta && lower === 'r')) return { kind: 'reload' };
    if ((key === 'F12' && bare) || (ctrl && shift && !alt && !meta && lower === 'i')) return { kind: 'devTools' };
  }

  if (!opts.isGuest) return null;

  if (key === 'F10' && bare) return { kind: 'send', action: 'menus' };
  if (key === 'F1' && bare) return { kind: 'send', action: 'help' };
  if (ctrl && !alt && !meta) {
    if (key === '=' || key === '+' || code === 'Equal' || code === 'NumpadAdd') return { kind: 'send', action: 'zoom-in' };
    if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') return { kind: 'send', action: 'zoom-out' };
    if (!shift && (key === '0' || code === 'Digit0' || code === 'Numpad0')) return { kind: 'send', action: 'zoom-reset' };
    if (!shift && (key === ',' || code === 'Comma')) return { kind: 'send', action: 'settings' };
  }
  return null;
}
