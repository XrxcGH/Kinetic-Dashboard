// The Iris ladder (THEME-SPEC section 2.2): a TS copy of the brand.css value of every color token the theme engine
// derives, per mode, with its class (section 2.3).  These are the default theme's colors (Iris: purple-tinted dark and
// lavender light surfaces); every preset and custom theme but Graphite derives from them.  Graphite is not derived: it
// is the Groundwork product tokens of brand.css's :root[data-theme-colors='graphite'] blocks as they are, and
// GRAPHITE_TOKENS below is their TS copy.  CSS cannot import TS, so tests/themeEngine.test.mjs compares both copies to
// brand.css (the same pattern as TITLEBAR_COLORS).  Pure data, no runtime imports.
//
//   S       primary ladder: the token's own lightness, its chroma scaled by the primary (never above Iris's), its hue
//           turned by the primary's hue offset from Iris
//   R       primary anchored: the primary itself plus the token's lightness offset from Iris (widget title bars, the tab
//           strip); --iris and --iris-deep copy the final --card-head-bg and --tabstrip-bg
//   AS      accent ladder (as S, from the accent; chroma up to 1.5 x Iris's); the rgba ones take the final --accent
//   AR      accent anchored (primary buttons)
//   ink     the light or dark ink, whichever reads better on the fill it sits on
//   shadow  the shadow color follows S; geometry and alphas are kept
//   icon    the checkbox mark, stroked in the final --accent-text
//   mark    --titlebar-mark: titlebarAccent() on the derived title bar (shared/titlebar.ts)
// Tokens not listed here never change with the theme: status (go, stop, warn), series, route, and pose colors, the
// brand constants --moss, --ember, and --gold, and every non-color token.
import type { ThemeName } from './theme';

export type TokenClass = 'S' | 'R' | 'AS' | 'AR' | 'ink' | 'shadow' | 'icon' | 'mark';

export interface ThemeToken {
  name: string;
  cls: TokenClass;
  /** The brand.css value in dark and light: '#rrggbb', 'rgba(r, g, b, a)', or the full shadow / url(). */
  dark: string;
  light: string;
}

/** The checkbox mark of brand.css with its stroke color (lowercase '#rrggbb'). */
export function iconCheck(strokeHex: string): string {
  const stroke = strokeHex.replace('#', '%23');
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.6 8.4l2.9 2.9 5.9-6.2' fill='none' stroke='${stroke}' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
}

/** Every derived token, in the order the engine writes them. */
export const THEME_TOKENS: readonly ThemeToken[] = [
  { name: '--bg', cls: 'S', dark: '#15101f', light: '#f6f2fb' },
  { name: '--bg-2', cls: 'S', dark: '#110c1a', light: '#eee7f7' },
  { name: '--panel', cls: 'S', dark: '#1f1832', light: '#fdfbff' },
  { name: '--panel-2', cls: 'S', dark: '#281f40', light: '#f4eefa' },
  { name: '--panel-hover', cls: 'S', dark: '#32274e', light: '#ebe2f6' },
  { name: '--border', cls: 'S', dark: '#3b2f58', light: '#d9cdea' },
  { name: '--border-strong', cls: 'S', dark: '#57477f', light: '#b7a5d4' },
  { name: '--border-input', cls: 'S', dark: '#8a7bb0', light: '#86759f' },
  { name: '--text', cls: 'S', dark: '#f5f1fb', light: '#1e1530' },
  { name: '--text-2', cls: 'S', dark: '#d2c8e4', light: '#3d3154' },
  { name: '--muted', cls: 'S', dark: '#aa9fc2', light: '#5f5378' },
  { name: '--tab-text', cls: 'S', dark: '#e9e0f7', light: '#efe8f9' },
  { name: '--tab-active-bg', cls: 'S', dark: '#e6dbf6', light: '#fdfbff' },
  { name: '--tab-active-text', cls: 'S', dark: '#2a1b45', light: '#4e356e' },
  { name: '--tab-chip-bg', cls: 'S', dark: 'rgba(10, 6, 18, 0.28)', light: 'rgba(10, 6, 18, 0.28)' },
  { name: '--card-head-hover', cls: 'S', dark: 'rgba(17, 10, 28, 0.24)', light: 'rgba(17, 10, 28, 0.2)' },
  { name: '--titlebar-bg', cls: 'S', dark: '#0d0914', light: '#e7def3' },
  { name: '--titlebar-text', cls: 'S', dark: '#f5f1fb', light: '#1e1530' },
  { name: '--titlebar-muted', cls: 'S', dark: '#d2c8e4', light: '#3d3154' },
  { name: '--titlebar-text-dim', cls: 'S', dark: '#aa9fc2', light: '#5f5378' },
  { name: '--titlebar-hover', cls: 'S', dark: '#241b36', light: '#d8cbea' },
  { name: '--titlebar-divider', cls: 'S', dark: '#57477f', light: '#b7a5d4' },
  { name: '--field-bg', cls: 'S', dark: '#181226', light: '#eee7f7' },
  { name: '--field-tile', cls: 'S', dark: '#211938', light: '#e4daf1' },
  { name: '--field-line', cls: 'S', dark: '#453868', light: '#b7a5d4' },
  { name: '--bg-glow', cls: 'S', dark: 'rgba(107, 74, 148, 0.2)', light: 'rgba(107, 74, 148, 0.08)' },
  { name: '--overlay', cls: 'S', dark: 'rgba(9, 5, 16, 0.62)', light: 'rgba(30, 21, 48, 0.4)' },
  { name: '--scroll-thumb', cls: 'S', dark: '#4a3c6e', light: '#c5b6de' },
  { name: '--scroll-thumb-hover', cls: 'S', dark: '#6b5a98', light: '#9f8bc4' },
  { name: '--iris-light', cls: 'S', dark: '#a98cd1', light: '#a98cd1' },
  { name: '--card-head-bg', cls: 'R', dark: '#6b4a94', light: '#6b4a94' },
  { name: '--card-head-bg-active', cls: 'R', dark: '#7d5aa8', light: '#5a3d80' },
  { name: '--tabstrip-bg', cls: 'R', dark: '#4e356e', light: '#4e356e' },
  { name: '--iris', cls: 'R', dark: '#6b4a94', light: '#6b4a94' },
  { name: '--iris-deep', cls: 'R', dark: '#4e356e', light: '#4e356e' },
  { name: '--accent', cls: 'AS', dark: '#b79ce0', light: '#6b4a94' },
  { name: '--accent-strong', cls: 'AS', dark: '#cbb6ee', light: '#4e356e' },
  { name: '--info', cls: 'AS', dark: '#b79ce0', light: '#6b4a94' },
  { name: '--accent-soft', cls: 'AS', dark: 'rgba(183, 156, 224, 0.16)', light: 'rgba(107, 74, 148, 0.11)' },
  { name: '--info-soft', cls: 'AS', dark: 'rgba(183, 156, 224, 0.14)', light: 'rgba(107, 74, 148, 0.1)' },
  { name: '--grid-line', cls: 'AS', dark: 'rgba(183, 156, 224, 0.07)', light: 'rgba(107, 74, 148, 0.08)' },
  { name: '--grid-line-strong', cls: 'AS', dark: 'rgba(183, 156, 224, 0.18)', light: 'rgba(107, 74, 148, 0.22)' },
  { name: '--btn-primary-bg', cls: 'AR', dark: '#7551a1', light: '#6b4a94' },
  { name: '--btn-primary-hover', cls: 'AR', dark: '#8360ad', light: '#5a3d80' },
  { name: '--card-head-text', cls: 'ink', dark: '#fbf8ff', light: '#fbf8ff' },
  { name: '--btn-primary-text', cls: 'ink', dark: '#fbf8ff', light: '#fbf8ff' },
  { name: '--accent-text', cls: 'ink', dark: '#1a1228', light: '#fbf8ff' },
  { name: '--shadow-1', cls: 'shadow', dark: '0 1px 2px rgba(6, 3, 12, 0.36), 0 2px 6px rgba(6, 3, 12, 0.22)', light: '0 1px 2px rgba(46, 27, 77, 0.08), 0 2px 6px rgba(46, 27, 77, 0.06)' },
  { name: '--shadow-2', cls: 'shadow', dark: '0 2px 4px rgba(6, 3, 12, 0.36), 0 8px 20px rgba(6, 3, 12, 0.34)', light: '0 2px 4px rgba(46, 27, 77, 0.09), 0 8px 20px rgba(46, 27, 77, 0.12)' },
  { name: '--shadow-3', cls: 'shadow', dark: '0 6px 14px rgba(6, 3, 12, 0.42), 0 22px 56px rgba(6, 3, 12, 0.55)', light: '0 6px 14px rgba(46, 27, 77, 0.13), 0 22px 56px rgba(46, 27, 77, 0.22)' },
  { name: '--titlebar-mark', cls: 'mark', dark: '#876ba9', light: '#6b4a94' },
  { name: '--icon-check', cls: 'icon', dark: iconCheck('#1a1228'), light: iconCheck('#fbf8ff') },
];

/** The two inks of each mode: PAPER (the --card-head-text ladder) and INK (Ink's --accent-text, Paper's --text). */
export const THEME_INKS: Record<ThemeName, { paper: string; ink: string }> = {
  dark: { paper: '#fbf8ff', ink: '#1a1228' },
  light: { paper: '#fbf8ff', ink: '#1e1530' },
};

/** Iris, the reference every offset is measured from. */
export const IRIS_REF = '#6b4a94';

/**
 * Graphite (the Groundwork product tokens, Specs/GROUNDWORK-PRODUCT-UI-GUIDE.md section 1): a copy of brand.css's
 * :root[data-theme-colors='graphite'] values of every token the engine derives for the other themes (except --bg-glow:
 * Graphite has no glow), plus --focus and the primary button edge.  The Settings gallery tile, the export tables, the
 * title bar, and the first paint read it; brand.css itself applies it on screen.
 */
export const GRAPHITE_TOKENS: Record<ThemeName, Readonly<Record<string, string>>> = {
  dark: {
    '--bg': '#1c2126',
    '--bg-2': '#161a1e',
    '--panel': '#222830',
    '--panel-2': '#282f36',
    '--panel-hover': '#313941',
    '--border': 'rgba(122, 117, 108, 0.35)',
    '--border-strong': 'rgba(122, 117, 108, 0.6)',
    '--border-input': '#99948a',
    '--text': '#f7f4ef',
    '--text-2': '#d6d1c8',
    '--muted': '#b3ada4',
    '--tab-text': '#e9e0f7',
    '--tab-active-bg': '#f7f4ef',
    '--tab-active-text': '#4e356e',
    '--tab-chip-bg': 'rgba(10, 12, 14, 0.28)',
    '--card-head-hover': 'rgba(17, 20, 24, 0.24)',
    '--titlebar-bg': '#111418',
    '--titlebar-text': '#f7f4ef',
    '--titlebar-muted': '#d6d1c8',
    '--titlebar-text-dim': '#b3ada4',
    '--titlebar-hover': '#1f2429',
    '--titlebar-divider': '#545350',
    '--field-bg': '#191d22',
    '--field-tile': '#222830',
    '--field-line': '#4b4b49',
    '--overlay': 'rgba(10, 12, 14, 0.62)',
    '--scroll-thumb': '#3d454e',
    '--scroll-thumb-hover': '#59626c',
    '--iris-light': '#a98cd1',
    '--card-head-bg': '#4e356e',
    '--card-head-bg-active': '#6b4a94',
    '--tabstrip-bg': '#4e356e',
    '--iris': '#6b4a94',
    '--iris-deep': '#4e356e',
    '--accent': '#b79ce0',
    '--accent-strong': '#cbb6ee',
    '--info': '#b79ce0',
    '--accent-soft': 'rgba(183, 156, 224, 0.12)',
    '--info-soft': 'rgba(183, 156, 224, 0.12)',
    '--grid-line': 'rgba(122, 117, 108, 0.1)',
    '--grid-line-strong': 'rgba(122, 117, 108, 0.22)',
    '--btn-primary-bg': '#4e356e',
    '--btn-primary-hover': '#6b4a94',
    '--card-head-text': '#f7f4ef',
    '--btn-primary-text': '#f7f4ef',
    '--accent-text': '#1c2126',
    '--shadow-1': '0 0 0 0 transparent',
    '--shadow-2': '0 0 0 0 transparent',
    '--shadow-3': '0 12px 32px rgba(8, 10, 12, 0.5)',
    '--titlebar-mark': '#a98cd1',
    '--icon-check': iconCheck('#1c2126'),
    '--focus': '#a98cd1',
    '--btn-primary-border': '#a98cd1',
    '--btn-primary-border-hover': '#a98cd1',
  },
  light: {
    '--bg': '#f7f4ef',
    '--bg-2': '#efebe4',
    '--panel': '#fbf9f6',
    '--panel-2': '#f1ede6',
    '--panel-hover': '#e8e3d9',
    '--border': '#dcd6ca',
    '--border-strong': '#c2bbae',
    '--border-input': '#7a756c',
    '--text': '#1c2126',
    '--text-2': '#3a4047',
    '--muted': '#575d63',
    '--tab-text': '#efe8f9',
    '--tab-active-bg': '#fbf9f6',
    '--tab-active-text': '#4e356e',
    '--tab-chip-bg': 'rgba(10, 12, 14, 0.28)',
    '--card-head-hover': 'rgba(17, 20, 24, 0.2)',
    '--titlebar-bg': '#eae5dc',
    '--titlebar-text': '#1c2126',
    '--titlebar-muted': '#3a4047',
    '--titlebar-text-dim': '#575d63',
    '--titlebar-hover': '#ddd7cc',
    '--titlebar-divider': '#c2bbae',
    '--field-bg': '#efebe4',
    '--field-tile': '#e4dfd4',
    '--field-line': '#c2bbae',
    '--overlay': 'rgba(28, 33, 38, 0.4)',
    '--scroll-thumb': '#c9c2b6',
    '--scroll-thumb-hover': '#a39c90',
    '--iris-light': '#a98cd1',
    '--card-head-bg': '#4e356e',
    '--card-head-bg-active': '#6b4a94',
    '--tabstrip-bg': '#4e356e',
    '--iris': '#6b4a94',
    '--iris-deep': '#4e356e',
    '--accent': '#6b4a94',
    '--accent-strong': '#4e356e',
    '--info': '#6b4a94',
    '--accent-soft': 'rgba(107, 74, 148, 0.11)',
    '--info-soft': 'rgba(107, 74, 148, 0.1)',
    '--grid-line': 'rgba(122, 117, 108, 0.1)',
    '--grid-line-strong': 'rgba(122, 117, 108, 0.24)',
    '--btn-primary-bg': '#4e356e',
    '--btn-primary-hover': '#6b4a94',
    '--card-head-text': '#f7f4ef',
    '--btn-primary-text': '#f7f4ef',
    '--accent-text': '#f7f4ef',
    '--shadow-1': '0 0 0 0 transparent',
    '--shadow-2': '0 0 0 0 transparent',
    '--shadow-3': '0 12px 32px rgba(28, 33, 38, 0.18)',
    '--titlebar-mark': '#6b4a94',
    '--icon-check': iconCheck('#f7f4ef'),
    '--focus': '#6b4a94',
    '--btn-primary-border': '#4e356e',
    '--btn-primary-border-hover': '#6b4a94',
  },
};

/** The two inks of Graphite in each mode: Paper (light text on chrome) and Graphite (dark text). */
export const GRAPHITE_INKS: Record<ThemeName, { paper: string; ink: string }> = {
  dark: { paper: '#f7f4ef', ink: '#1c2126' },
  light: { paper: '#f7f4ef', ink: '#1c2126' },
};

/**
 * Fixed tokens the engine checks on derived surfaces (THEME-SPEC 2.4 row 14) and never changes; brand.css values (the
 * dark --stop-soft is Iris's 0.15; Graphite's own is 0.13).
 */
export const FIXED_TOKENS: Record<ThemeName, Readonly<Record<string, string>>> = {
  dark: {
    '--gold': '#ffb81c',
    '--go': '#7cc69a',
    '--go-soft': 'rgba(124, 198, 154, 0.15)',
    '--go-btn': '#7cc69a',
    '--stop': '#f08e77',
    '--stop-soft': 'rgba(240, 142, 119, 0.15)',
    '--stop-btn': '#b8452a',
    '--warn': '#ffb81c',
    '--warn-soft': 'rgba(255, 184, 28, 0.14)',
    '--warn-btn': '#ffb81c',
    '--series-1': '#b99cf5',
    '--series-2': '#4fc8bd',
    '--series-3': '#f2799c',
    '--series-4': '#b5d65e',
    '--series-5': '#e693d8',
    '--series-6': '#8fa3f5',
    '--series-7': '#efab5f',
    '--series-8': '#d9c49c',
    '--route-red': '#ff7b72',
    '--route-blue': '#7cb0ff',
    '--route-intake': '#5fd38c',
    '--route-score': '#ffc94a',
    '--route-wait': '#b0a8c0',
    '--route-error': '#ff9b3d',
    '--pose-fix': '#3ddc97',
    '--pose-odo': '#ffa24c',
  },
  light: {
    '--gold': '#ffb81c',
    '--go': '#2d6847',
    '--go-soft': 'rgba(45, 104, 71, 0.11)',
    '--go-btn': '#2d6847',
    '--stop': '#933722',
    '--stop-soft': 'rgba(184, 69, 42, 0.11)',
    '--stop-btn': '#b8452a',
    '--warn': '#7a5200',
    '--warn-soft': 'rgba(255, 184, 28, 0.2)',
    '--warn-btn': '#ffb81c',
    '--series-1': '#6a45c4',
    '--series-2': '#0f7a70',
    '--series-3': '#b8325f',
    '--series-4': '#5f7414',
    '--series-5': '#a0388f',
    '--series-6': '#3f55c0',
    '--series-7': '#a3540e',
    '--series-8': '#7a6540',
    '--route-red': '#b3261e',
    '--route-blue': '#2a58b8',
    '--route-intake': '#1d6b3f',
    '--route-score': '#7f5700',
    '--route-wait': '#5c566b',
    '--route-error': '#a14800',
    '--pose-fix': '#0b6e4b',
    '--pose-odo': '#9a4a00',
  },
};
