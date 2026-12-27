// Fixed color tables for exported images (PNG sheets), one per export theme.  Exports never flip <html data-theme>
// and never read the document's styles: they draw from these tables (lib/exportPalette.ts).  A theme other than the
// default lays the theme engine's derived tokens and its export accent tokens on top (lib/accent.ts
// exportThemeTokens; THEME-SPEC 2.9); the default uses the tables as they are, and Graphite uses its own fixed tables
// (GRAPHITE_EXPORT_TOKENS).  Pure data, so node tests load it.
//
//   ink    the default (Iris) values of styles/brand.css in the dark theme
//   paper  the same for the light theme
//   print  paper on white: only the background and surface tokens change; text and accent tokens stay paper
//
// Every table also holds --radius-sm at the default corner radius (a user's corner setting never leaks into an
// export) and the three export accent tokens at their Iris values (exportAccent('#6b4a94', theme)).
// tests/export-contrast.test.mjs fails when an ink or paper value drifts from brand.css, when a token read by
// paletteFrom (lib/canvas.ts) or routeColors (field/routeColors.ts) is missing, or when a pair drops below WCAG AA.
import type { ExportTheme } from './accent.ts';

export type { ExportTheme } from './accent.ts';

const INK: Record<string, string> = {
  // surfaces, rules, and text
  '--bg': '#15101f',
  '--bg-2': '#110c1a',
  '--panel': '#1f1832',
  '--panel-2': '#281f40',
  '--panel-hover': '#32274e',
  '--border': '#3b2f58',
  '--border-strong': '#57477f',
  '--border-input': '#8a7bb0',
  '--text': '#f5f1fb',
  '--text-2': '#d2c8e4',
  '--muted': '#aa9fc2',
  // accent and chrome
  '--accent': '#b79ce0',
  '--accent-strong': '#cbb6ee',
  '--accent-soft': 'rgba(183, 156, 224, 0.16)',
  '--accent-text': '#1a1228',
  '--card-head-bg': '#6b4a94',
  '--card-head-bg-active': '#7d5aa8',
  '--card-head-text': '#fbf8ff',
  '--card-head-hover': 'rgba(17, 10, 28, 0.24)',
  '--tabstrip-bg': '#4e356e',
  '--tab-active-bg': '#e6dbf6',
  '--tab-active-text': '#2a1b45',
  '--btn-primary-bg': '#7551a1',
  '--btn-primary-hover': '#8360ad',
  '--btn-primary-text': '#fbf8ff',
  '--info': '#b79ce0',
  '--info-soft': 'rgba(183, 156, 224, 0.14)',
  '--grid-line': 'rgba(183, 156, 224, 0.07)',
  '--grid-line-strong': 'rgba(183, 156, 224, 0.18)',
  '--bg-glow': 'rgba(107, 74, 148, 0.2)',
  '--iris': '#6b4a94',
  '--iris-light': '#a98cd1',
  '--iris-deep': '#4e356e',
  // status
  '--go': '#7cc69a',
  '--go-soft': 'rgba(124, 198, 154, 0.15)',
  '--stop': '#f08e77',
  '--stop-soft': 'rgba(240, 142, 119, 0.15)',
  '--warn': '#ffb81c',
  '--warn-soft': 'rgba(255, 184, 28, 0.14)',
  // field, route, and pose source
  '--field-bg': '#181226',
  '--field-tile': '#211938',
  '--field-line': '#453868',
  '--route-red': '#ff7b72',
  '--route-blue': '#7cb0ff',
  '--route-intake': '#5fd38c',
  '--route-score': '#ffc94a',
  '--route-wait': '#b0a8c0',
  '--route-error': '#ff9b3d',
  '--pose-fix': '#3ddc97',
  '--pose-odo': '#ffa24c',
  // graph lines (SERIES_COLORS_INK)
  '--series-1': '#b99cf5',
  '--series-2': '#4fc8bd',
  '--series-3': '#f2799c',
  '--series-4': '#b5d65e',
  '--series-5': '#e693d8',
  '--series-6': '#8fa3f5',
  '--series-7': '#efab5f',
  '--series-8': '#d9c49c',
  // shape (the default corner radius) and the export accent (Iris)
  '--radius-sm': '8px',
  '--export-accent-fill': '#9077af',
  '--export-accent-fill-text': '#1a1228',
  '--export-accent-line': '#7a5c9f',
};

const PAPER: Record<string, string> = {
  '--bg': '#f6f2fb',
  '--bg-2': '#eee7f7',
  '--panel': '#fdfbff',
  '--panel-2': '#f4eefa',
  '--panel-hover': '#ebe2f6',
  '--border': '#d9cdea',
  '--border-strong': '#b7a5d4',
  '--border-input': '#86759f',
  '--text': '#1e1530',
  '--text-2': '#3d3154',
  '--muted': '#5f5378',
  '--accent': '#6b4a94',
  '--accent-strong': '#4e356e',
  '--accent-soft': 'rgba(107, 74, 148, 0.11)',
  '--accent-text': '#fbf8ff',
  '--card-head-bg': '#6b4a94',
  '--card-head-bg-active': '#5a3d80',
  '--card-head-text': '#fbf8ff',
  '--card-head-hover': 'rgba(17, 10, 28, 0.2)',
  '--tabstrip-bg': '#4e356e',
  '--tab-active-bg': '#fdfbff',
  '--tab-active-text': '#4e356e',
  '--btn-primary-bg': '#6b4a94',
  '--btn-primary-hover': '#5a3d80',
  '--btn-primary-text': '#fbf8ff',
  '--info': '#6b4a94',
  '--info-soft': 'rgba(107, 74, 148, 0.1)',
  '--grid-line': 'rgba(107, 74, 148, 0.08)',
  '--grid-line-strong': 'rgba(107, 74, 148, 0.22)',
  '--bg-glow': 'rgba(107, 74, 148, 0.08)',
  '--iris': '#6b4a94',
  '--iris-light': '#a98cd1',
  '--iris-deep': '#4e356e',
  '--go': '#2d6847',
  '--go-soft': 'rgba(45, 104, 71, 0.11)',
  '--stop': '#933722',
  '--stop-soft': 'rgba(184, 69, 42, 0.11)',
  '--warn': '#7a5200',
  '--warn-soft': 'rgba(255, 184, 28, 0.2)',
  '--field-bg': '#eee7f7',
  '--field-tile': '#e4daf1',
  '--field-line': '#b7a5d4',
  '--route-red': '#b3261e',
  '--route-blue': '#2a58b8',
  '--route-intake': '#1d6b3f',
  '--route-score': '#7f5700',
  '--route-wait': '#5c566b',
  '--route-error': '#a14800',
  '--pose-fix': '#0b6e4b',
  '--pose-odo': '#9a4a00',
  '--series-1': '#6a45c4',
  '--series-2': '#0f7a70',
  '--series-3': '#b8325f',
  '--series-4': '#5f7414',
  '--series-5': '#a0388f',
  '--series-6': '#3f55c0',
  '--series-7': '#a3540e',
  '--series-8': '#7a6540',
  '--radius-sm': '8px',
  '--export-accent-fill': '#6b4a94',
  '--export-accent-fill-text': '#fbf8ff',
  '--export-accent-line': '#6b4a94',
};

/** The background and surface tokens that Print sets toward white (lib/accent.ts EXPORT_SURFACES.print matches). */
export const PRINT_SURFACES: Readonly<Record<string, string>> = {
  '--bg': '#ffffff',
  '--bg-2': '#f8f6fb',
  '--panel': '#ffffff',
  '--panel-2': '#f8f6fb',
  '--panel-hover': '#f1ecf7',
  '--field-bg': '#ffffff',
  '--field-tile': '#f4f0f9',
};

/** Color (and --radius-sm) tokens of each export theme; read through exportPalette(theme, accent).read(name). */
export const EXPORT_TOKENS: Readonly<Record<ExportTheme, Readonly<Record<string, string>>>> = {
  ink: INK,
  paper: PAPER,
  print: { ...PAPER, ...PRINT_SURFACES },
};

/**
 * Graphite's tables (brand.css's graphite blocks), with the dark rules flattened: on screen they are Stone at 35% and
 * 60%; a sheet strokes them as opaque colors, so here they are that Stone already laid over --panel.
 */
const GRAPHITE_INK: Record<string, string> = {
  // surfaces, rules, and text
  '--bg': '#1c2126',
  '--bg-2': '#161a1e',
  '--panel': '#222830',
  '--panel-2': '#282f36',
  '--panel-hover': '#313941',
  // The dark rules are Stone at 35% and 60% on screen; a sheet strokes them as opaque colors, so here they are that
  // Stone already laid over --panel, where the sheets draw them (the same look, and a hex every writer can read).
  '--border': '#414345',
  '--border-strong': '#575654',
  '--border-input': '#99948a',
  '--text': '#f7f4ef',
  '--text-2': '#d6d1c8',
  '--muted': '#b3ada4',
  // accent and chrome
  '--accent': '#b79ce0',
  '--accent-strong': '#cbb6ee',
  '--accent-soft': 'rgba(183, 156, 224, 0.12)',
  '--accent-text': '#1c2126',
  '--card-head-bg': '#4e356e',
  '--card-head-bg-active': '#6b4a94',
  '--card-head-text': '#f7f4ef',
  '--card-head-hover': 'rgba(17, 20, 24, 0.24)',
  '--tabstrip-bg': '#4e356e',
  '--tab-active-bg': '#f7f4ef',
  '--tab-active-text': '#4e356e',
  '--btn-primary-bg': '#4e356e',
  '--btn-primary-hover': '#6b4a94',
  '--btn-primary-text': '#f7f4ef',
  '--info': '#b79ce0',
  '--info-soft': 'rgba(183, 156, 224, 0.12)',
  '--grid-line': 'rgba(122, 117, 108, 0.1)',
  '--grid-line-strong': 'rgba(122, 117, 108, 0.22)',
  '--iris': '#6b4a94',
  '--iris-light': '#a98cd1',
  '--iris-deep': '#4e356e',
  // status
  '--go': '#7cc69a',
  '--go-soft': 'rgba(124, 198, 154, 0.15)',
  '--stop': '#f08e77',
  '--stop-soft': 'rgba(240, 142, 119, 0.13)',
  '--warn': '#ffb81c',
  '--warn-soft': 'rgba(255, 184, 28, 0.14)',
  // field, route, and pose source
  '--field-bg': '#191d22',
  '--field-tile': '#222830',
  '--field-line': '#4b4b49',
  '--route-red': '#ff7b72',
  '--route-blue': '#7cb0ff',
  '--route-intake': '#5fd38c',
  '--route-score': '#ffc94a',
  '--route-wait': '#b0a8c0',
  '--route-error': '#ff9b3d',
  '--pose-fix': '#3ddc97',
  '--pose-odo': '#ffa24c',
  // graph lines (SERIES_COLORS_INK)
  '--series-1': '#b99cf5',
  '--series-2': '#4fc8bd',
  '--series-3': '#f2799c',
  '--series-4': '#b5d65e',
  '--series-5': '#e693d8',
  '--series-6': '#8fa3f5',
  '--series-7': '#efab5f',
  '--series-8': '#d9c49c',
  // shape (the default corner radius) and the export accent (Iris)
  '--radius-sm': '8px',
  '--export-accent-fill': '#9780b4',
  '--export-accent-fill-text': '#1c2126',
  '--export-accent-line': '#8165a4',
};

const GRAPHITE_PAPER: Record<string, string> = {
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
  '--accent': '#6b4a94',
  '--accent-strong': '#4e356e',
  '--accent-soft': 'rgba(107, 74, 148, 0.11)',
  '--accent-text': '#f7f4ef',
  '--card-head-bg': '#4e356e',
  '--card-head-bg-active': '#6b4a94',
  '--card-head-text': '#f7f4ef',
  '--card-head-hover': 'rgba(17, 20, 24, 0.2)',
  '--tabstrip-bg': '#4e356e',
  '--tab-active-bg': '#fbf9f6',
  '--tab-active-text': '#4e356e',
  '--btn-primary-bg': '#4e356e',
  '--btn-primary-hover': '#6b4a94',
  '--btn-primary-text': '#f7f4ef',
  '--info': '#6b4a94',
  '--info-soft': 'rgba(107, 74, 148, 0.1)',
  '--grid-line': 'rgba(122, 117, 108, 0.1)',
  '--grid-line-strong': 'rgba(122, 117, 108, 0.24)',
  '--iris': '#6b4a94',
  '--iris-light': '#a98cd1',
  '--iris-deep': '#4e356e',
  '--go': '#2d6847',
  '--go-soft': 'rgba(45, 104, 71, 0.11)',
  '--stop': '#933722',
  '--stop-soft': 'rgba(184, 69, 42, 0.11)',
  '--warn': '#7a5200',
  '--warn-soft': 'rgba(255, 184, 28, 0.2)',
  '--field-bg': '#efebe4',
  '--field-tile': '#e4dfd4',
  '--field-line': '#c2bbae',
  '--route-red': '#b3261e',
  '--route-blue': '#2a58b8',
  '--route-intake': '#1d6b3f',
  '--route-score': '#7f5700',
  '--route-wait': '#5c566b',
  '--route-error': '#a14800',
  '--pose-fix': '#0b6e4b',
  '--pose-odo': '#9a4a00',
  '--series-1': '#6a45c4',
  '--series-2': '#0f7a70',
  '--series-3': '#b8325f',
  '--series-4': '#5f7414',
  '--series-5': '#a0388f',
  '--series-6': '#3f55c0',
  '--series-7': '#a3540e',
  '--series-8': '#7a6540',
  '--radius-sm': '8px',
  '--export-accent-fill': '#6b4a94',
  '--export-accent-fill-text': '#f7f4ef',
  '--export-accent-line': '#6b4a94',
};

/** Graphite's Print surfaces: white, with warm neutral raised fills. */
export const GRAPHITE_PRINT_SURFACES: Readonly<Record<string, string>> = {
  '--bg': '#ffffff',
  '--bg-2': '#f9f7f3',
  '--panel': '#ffffff',
  '--panel-2': '#f9f7f3',
  '--panel-hover': '#f2eee8',
  '--field-bg': '#ffffff',
  '--field-tile': '#f5f2ec',
};

/** Graphite's color (and --radius-sm) tokens of each export theme. */
export const GRAPHITE_EXPORT_TOKENS: Readonly<Record<ExportTheme, Readonly<Record<string, string>>>> = {
  ink: GRAPHITE_INK,
  paper: GRAPHITE_PAPER,
  print: { ...GRAPHITE_PAPER, ...GRAPHITE_PRINT_SURFACES },
};

/** Graph-line colors of each export theme: the values of SERIES_COLORS_INK and SERIES_COLORS_PAPER in lib/theme.ts. */
export const EXPORT_SERIES: Readonly<Record<ExportTheme, readonly string[]>> = {
  ink: ['#b99cf5', '#4fc8bd', '#f2799c', '#b5d65e', '#e693d8', '#8fa3f5', '#efab5f', '#d9c49c'],
  paper: ['#6a45c4', '#0f7a70', '#b8325f', '#5f7414', '#a0388f', '#3f55c0', '#a3540e', '#7a6540'],
  print: ['#6a45c4', '#0f7a70', '#b8325f', '#5f7414', '#a0388f', '#3f55c0', '#a3540e', '#7a6540'],
};
