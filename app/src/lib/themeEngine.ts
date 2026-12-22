// The theme engine (THEME-SPEC section 2): every color token of both modes derived from a primary and an accent color,
// then pushed to WCAG AA on the values that are actually written.  Pure (no React, no DOM), so node tests, the export
// palette, and the Settings previews share it.
//
// Derivation (section 2.3, token classes in ./themeTokens.ts).  OKLCH; Iris = #6b4a94 = (L0, C0, H0); the primary P,
// the accent A.  kP = min(1, Cp / C0) and kA = min(1.5, Ca / C0); the hue offsets dhP = Hp - H0 and dhA = Ha - H0 are 0
// for an achromatic color (C < 0.02).
//   S   (L_T, C_T x kP, H_T + dhP)                          surfaces, rules, text, the title bar, the field, the inks
//   R   (Lp + s (L_T - L0), Cp x C_T / C0, Hp + H_T - H0)   widget title bars and the tab strip: the primary's own hex
//   AS  (L_T, C_T x kA, H_T + dhA)                          --accent, --accent-strong, --info (and their tints)
//   AR  (La + s (L_T - L0), Ca x C_T / C0, Ha + H_T - H0)   primary buttons: the accent's own hex
// s is +1 when the light ink (PAPER) reads better on the anchor (Iris's case), -1 when the dark ink (INK) does, so a
// state shade always moves away from its text; the tab strip always uses +1 (it is darker, under light tab text).
// Iris in, brand.css out: every formula is the identity for Iris and no check moves anything, so the default writes
// nothing at all (themeCss gives '') and tests/themeEngine.test.mjs compares every derived value to brand.css.
// Graphite (GRAPHITE_INPUT) is not derived: brand.css holds its blocks, so it writes no CSS either, only
// <html data-theme-colors='graphite'>; deriveTheme() gives its fixed values (graphiteTheme()) for the previews, the
// exports, the title bar, and the first paint.
//
// AA enforcement (section 2.4) runs on the written values (rounded #rrggbb; rgba composited over its rounded base):
//   1-2   --card-head-text on the title bar, active, and with --card-head-hover on top ............ 4.5
//         (a panel head's subtitle is drawn at full strength under a theme: components/panelKit.css .sp-panel-sub)
//   3-5   tab text on the strip, a hovered tab, and a mode tag; --gold on the strip (3); the active pill (3) and its text
//   6     --text, --text-2, --muted on the five surfaces and on --bg under --bg-glow ............... 4.5
//   7     --accent, --accent-strong, --info on the same six and on their own tints ................... 4.5
//   8     text on --accent-soft over four surfaces: the tint fades (0.01 steps, not below 0.06) ..... 4.5
//   9     --border-input on the five surfaces and the field mat (--field-bg, --field-tile) ........... 3
//   10    title bar text, muted, and dim on the bar (text on the hover fill too) ..................... 4.5
//   11    --btn-primary-text on the button and its hover ............................................ 4.5
//   12    --accent-text on --accent (checkbox mark, solid accent fills) ............................. 4.5
//   13    --titlebar-mark on the bar and its hover fill: titlebarAccent() ............................ 3
//   14    safety net: the fixed status, series, route, and pose colors on the derived surfaces; a failing SURFACE moves
//         (never a fixed token), then rows 6 to 10 run again.  It does not trigger for any preset.
// A push keeps C and H and steps L by 0.005 (up to 200 steps, then black or white); a state shade that fails is first
// mirrored to the other side of its base, so a hover never ends up a near copy of it.
import { contrast, fromOklch, oklabDistance, over, parseHex, toHex, toOklch, type Oklch, type Rgb } from '../../shared/colorMath.ts';
import { TITLEBAR_COLORS, titlebarAccent } from '../../shared/titlebar.ts';
import { PRINT_SURFACES } from './exportTokens.ts';
import { FIXED_TOKENS, GRAPHITE_INKS, GRAPHITE_TOKENS, IRIS_REF, THEME_INKS, THEME_TOKENS, iconCheck } from './themeTokens.ts';
import { GRAPHITE_THEME_ID, themePreset } from './themePresets.ts';

export type ThemeMode = 'dark' | 'light';

/** What the engine derives from: lowercase '#rrggbb' (anything else falls back to Iris).  null is the Iris default. */
export interface ThemeInput {
  primary: string;
  accent: string;
  /** 'graphite': the Graphite preset, whose values are fixed (GRAPHITE_INPUT); the colors are then only its chrome. */
  fixed?: 'graphite';
}

export interface Adjustment {
  token: string;
  mode: ThemeMode;
  /** The value before and after AA enforcement ('#rrggbb'; the 'rgba(...)' strings for a faded tint). */
  from: string;
  to: string;
  /** Set for the anchored tokens only: the primary's title bars and strip, the accent's primary buttons. */
  role: 'primary' | 'accent' | null;
  reason: 'title text' | 'tab text' | 'button text' | 'text' | 'accent' | 'border' | 'surface';
  /** oklabDistance(from, to). */
  deltaE: number;
}

export interface DerivedTheme {
  mode: ThemeMode;
  /** Every derived token (./themeTokens.ts), including --titlebar-mark. */
  vars: Record<string, string>;
  /** User-visible: an anchored token (--card-head-bg, --btn-primary-bg) moved with deltaE >= 0.02. */
  adjusted: Adjustment[];
  /** Everything that moved, for tests and debugging. */
  internal: Adjustment[];
  /** Status colors this theme looks like (section 2.7). */
  lookalike: ('go' | 'stop' | 'warn')[];
  /** The title-bar colors for the Electron caption overlay and the pre-paint (section 2.8). */
  titleBar: { bg: string; text: string; dim: string; hover: string };
  /** The derived light (PAPER) and dark (INK) inks of this mode, '#rrggbb' (the export accent fill reads them). */
  inks: { paper: string; ink: string };
}

/** Least visible change that counts as "adjusted" for the user (Delta E OK). */
export const VISIBLE_DELTA_E = 0.02;
/** Closer than this to a status color (Delta E OK) is a look-alike. */
export const LOOKALIKE_DELTA_E = 0.06;
/** Below this OKLCH chroma a color has no hue (its hue offset is 0). */
const ACHROMATIC = 0.02;
/** Floor of the --accent-soft fade (today's rule). */
const SOFT_MIN = 0.06;

const IRIS_RGB = parseHex(IRIS_REF) as Rgb;
const [L0, C0, H0] = toOklch(IRIS_RGB);

// ------------------------------------------------------------------------------------------------ reference ladder

interface RefColor {
  rgb: Rgb;
  /** null for an opaque color */
  a: number | null;
}

const RGBA = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/;
const RGBA_ANY = /rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/g;

function parseRef(v: string): RefColor | null {
  const h = /^#[0-9a-f]{6}$/i.test(v) ? parseHex(v) : null;
  if (h) return { rgb: h, a: null };
  const m = RGBA.exec(v);
  return m ? { rgb: [+m[1], +m[2], +m[3]], a: +m[4] } : null;
}

type Surface = 'screen' | 'print';

/** Token name -> its brand.css value in that mode (print: PRINT_SURFACES replace the light surfaces). */
function refTable(mode: ThemeMode, surface: Surface): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of THEME_TOKENS) out[t.name] = t[mode];
  if (surface === 'print') for (const [k, v] of Object.entries(PRINT_SURFACES)) if (k in out) out[k] = v;
  return out;
}

const hue = (h: number) => ((h % 360) + 360) % 360;
const rnd = (c: Rgb): Rgb => [Math.max(0, Math.min(255, Math.round(c[0]))), Math.max(0, Math.min(255, Math.round(c[1]))), Math.max(0, Math.min(255, Math.round(c[2])))];
const written = (c: Oklch): Rgb => rnd(fromOklch(c));
const rgba = (c: Rgb, a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

// ------------------------------------------------------------------------------------------------ derivation

const CACHE_MAX = 32;
const cache = new Map<string, DerivedTheme>();

/** A '#rrggbb' input, lowercase; invalid colors fall back to Iris. */
function inputHex(v: unknown): string {
  const c = typeof v === 'string' ? parseHex(v) : null;
  return c ? toHex(c) : IRIS_REF;
}

/** True when the input is Iris / Iris (brand.css as is), or none.  Graphite is never the default. */
export function isDefaultInput(input: ThemeInput | null | undefined): boolean {
  return !input || (!input.fixed && inputHex(input.primary) === IRIS_REF && inputHex(input.accent) === IRIS_REF);
}

const GRAPHITE_PRESET = themePreset(GRAPHITE_THEME_ID)!;

/** The Graphite preset as an engine input: its chrome colors (Iris Deep and Iris), marked fixed. */
export const GRAPHITE_INPUT: Readonly<ThemeInput> = Object.freeze({ primary: GRAPHITE_PRESET.primary, accent: GRAPHITE_PRESET.accent, fixed: 'graphite' as const });

/**
 * What the engine draws a resolved theme with: null for the Iris default, GRAPHITE_INPUT for Graphite, otherwise its
 * pair of colors.
 */
export function themeInputOf(r: { id: string; primary: string; accent: string; isDefault: boolean }): ThemeInput | null {
  if (r.isDefault) return null;
  if (r.id === GRAPHITE_THEME_ID) return GRAPHITE_INPUT;
  return { primary: r.primary, accent: r.accent };
}

/**
 * The derived tokens of one mode.  Memoized (32 entries) on primary, accent, mode, and surface: the Settings pickers
 * call it on every drag frame.  `surface` 'print' derives the Print export (PRINT_SURFACES through the S formula).
 * Graphite (GRAPHITE_INPUT) gives its fixed values.
 */
export function deriveTheme(input: ThemeInput, mode: ThemeMode, surface: Surface = 'screen'): DerivedTheme {
  // Graphite is fixed, not derived (its Print table is lib/exportTokens.ts GRAPHITE_PRINT_SURFACES, read by the exports).
  if (input?.fixed === 'graphite') return graphiteTheme(mode);
  const primary = inputHex(input?.primary);
  const accent = inputHex(input?.accent);
  const m: ThemeMode = mode === 'light' ? 'light' : 'dark';
  const s: Surface = surface === 'print' ? 'print' : 'screen';
  const key = `${primary}|${accent}|${m}|${s}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const out = derive(primary, accent, m, s);
  cache.set(key, out);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return out;
}

function derive(primaryHex: string, accentHex: string, mode: ThemeMode, surface: Surface): DerivedTheme {
  const ref = refTable(mode, surface);
  const fixed = FIXED_TOKENS[mode];
  const primaryRgb = parseHex(primaryHex) as Rgb;
  const accentRgb = parseHex(accentHex) as Rgb;
  const P = toOklch(primaryRgb);
  const A = toOklch(accentRgb);
  const kP = Math.min(1, P[1] / C0);
  const kA = Math.min(1.5, A[1] / C0);
  const dhP = P[1] < ACHROMATIC ? 0 : P[2] - H0;
  const dhA = A[1] < ACHROMATIC ? 0 : A[2] - H0;
  const ladderP = (c: Rgb): Oklch => {
    const [L, C, H] = toOklch(c);
    return [L, C * kP, hue(H + dhP)];
  };
  const ladderA = (c: Rgb): Oklch => {
    const [L, C, H] = toOklch(c);
    return [L, C * kA, hue(H + dhA)];
  };
  const anchored = (anchor: Oklch, c: Rgb, sign: number): Oklch => {
    const [L, C, H] = toOklch(c);
    return [anchor[0] + sign * (L - L0), anchor[1] * (C / C0), hue(anchor[2] + (H - H0))];
  };

  /** OKLCH of every opaque color (the color part of an rgba token too), and the alpha of the rgba ones. */
  const lch: Record<string, Oklch> = {};
  const alpha: Record<string, number> = {};
  const fixedRgb = (k: string) => parseRef(fixed[k])!;

  // the inks
  const paper = written(ladderP(parseHex(THEME_INKS[mode].paper) as Rgb));
  const ink = written(ladderP(parseHex(THEME_INKS[mode].ink) as Rgb));
  const lightHead = contrast(paper, primaryRgb) >= contrast(ink, primaryRgb);
  const headText = lightHead ? paper : ink;
  const btnLight = contrast(paper, accentRgb) >= contrast(ink, accentRgb);
  const btnText = btnLight ? paper : ink;

  for (const t of THEME_TOKENS) {
    const r = parseRef(ref[t.name]);
    if (!r) continue; // shadow, icon, mark: below
    if (r.a != null) alpha[t.name] = r.a;
    switch (t.cls) {
      case 'S':
        lch[t.name] = ladderP(r.rgb);
        break;
      case 'R':
        lch[t.name] = anchored(P, r.rgb, t.name === '--tabstrip-bg' || t.name === '--iris-deep' ? 1 : lightHead ? 1 : -1);
        break;
      case 'AS':
        lch[t.name] = ladderA(r.rgb);
        break;
      case 'AR':
        lch[t.name] = anchored(A, r.rgb, btnLight ? 1 : -1);
        break;
      default:
    }
  }
  // Under dark title text, the hover veil of a button on the bar is light (as today's team color does).
  const whiteVeil = !lightHead;
  if (whiteVeil) {
    lch['--card-head-hover'] = toOklch([255, 255, 255]);
    alpha['--card-head-hover'] = 0.28;
  }
  /** The written color of a token. */
  const W = (k: string): Rgb => written(lch[k]);
  /** A token's tint composited over the opaque `bg`. */
  const tint = (k: string, bg: Rgb): Rgb => over(W(k), alpha[k], bg);
  const original: Record<string, string> = {};
  for (const k of Object.keys(lch)) original[k] = toHex(W(k));
  const reasons: Record<string, Adjustment['reason']> = {};

  const push = (k: string, ok: (c: Rgb) => boolean, dir: number, reason: Adjustment['reason']) => {
    const c = lch[k];
    if (ok(written(c))) return;
    reasons[k] ??= reason;
    for (let i = 1; i <= 200; i++) {
      const cand: Oklch = [Math.max(0, Math.min(1, c[0] + dir * 0.005 * i)), c[1], c[2]];
      if (ok(written(cand))) {
        lch[k] = cand;
        return;
      }
    }
    lch[k] = [dir > 0 ? 1 : 0, 0, c[2]];
  };
  const mirror = (k: string, base: string, ok: (c: Rgb) => boolean, reason: Adjustment['reason']) => {
    const c = lch[k];
    if (ok(written(c))) return;
    const b = lch[base];
    const cand: Oklch = [b[0] - (c[0] - b[0]), c[1], c[2]];
    if (ok(written(cand))) {
      reasons[k] ??= reason;
      lch[k] = cand;
    }
  };

  const SURF5 = ['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover'];
  const FOUR = ['--bg', '--bg-2', '--panel', '--panel-2'];
  const LINE_BACKS = ['--bg', '--bg-2', '--panel', '--panel-2', '--field-bg', '--field-tile'];
  /** Ink: text moves up (lighter); Paper: down. */
  const away = mode === 'dark' ? 1 : -1;
  const six = (): Rgb[] => [...SURF5.map(W), tint('--bg-glow', W('--bg'))];

  // 1-2 widget title bars
  const headOk = (c: Rgb) => contrast(c, headText) >= 4.5 && contrast(over(W('--card-head-hover'), alpha['--card-head-hover'], c), headText) >= 4.5;
  const headAway = lightHead ? -1 : 1;
  push('--card-head-bg', headOk, headAway, 'title text');
  mirror('--card-head-bg-active', '--card-head-bg', headOk, 'title text');
  push('--card-head-bg-active', headOk, headAway, 'title text');
  lch['--iris'] = lch['--card-head-bg'];

  // 3-5 the tab strip
  const gold = fixedRgb('--gold').rgb;
  const stripOk = (c: Rgb) => {
    const text = W('--tab-text');
    const hovered = over(text, 0.14, c);
    return (
      contrast(c, text) >= 4.5 &&
      contrast(hovered, text) >= 4.5 &&
      contrast(over(W('--tab-chip-bg'), alpha['--tab-chip-bg'], hovered), text) >= 4.5 &&
      contrast(c, gold) >= 3
    );
  };
  push('--tabstrip-bg', stripOk, -1, 'tab text');
  lch['--iris-deep'] = lch['--tabstrip-bg'];
  push('--tab-active-bg', (c) => contrast(c, W('--tabstrip-bg')) >= 3, 1, 'tab text');
  push('--tab-active-text', (c) => contrast(c, W('--tab-active-bg')) >= 4.5, -1, 'tab text');

  // 6-12 text, accents, tints, borders, the title bar, primary buttons
  let softA = alpha['--accent-soft'];
  let accentText: Rgb = paper;
  const textRows = () => {
    for (const k of ['--text', '--text-2', '--muted']) push(k, (c) => six().every((sf) => contrast(c, sf) >= 4.5), away, 'text');
    const accentOk = (c: Rgb) => six().every((sf) => contrast(c, sf) >= 4.5) && FOUR.every((sf) => contrast(c, over(c, softA, W(sf))) >= 4.5);
    push('--accent', accentOk, away, 'accent');
    for (const [k, soft] of [
      ['--accent-strong', '--accent-soft'],
      ['--info', '--info-soft'],
    ] as const) {
      push(k, (c) => six().every((sf) => contrast(c, sf) >= 4.5) && FOUR.every((sf) => contrast(c, over(W('--accent'), soft === '--accent-soft' ? softA : alpha[soft], W(sf))) >= 4.5), away, 'accent');
    }
    // 12: the ink on a solid accent fill; if neither ink reads, the accent moves away from the better one
    const acc = W('--accent');
    accentText = contrast(paper, acc) >= contrast(ink, acc) ? paper : ink;
    if (contrast(accentText, acc) < 4.5) {
      const dir = accentText === paper ? -1 : 1;
      push('--accent', (c) => accentOk(c) && contrast(c, accentText) >= 4.5, dir, 'accent');
    }
    // 8: the tint under selected rows and focused menu items holds text, so it fades until every text color reads
    const mutedOk = (a: number) => FOUR.every((sf) => ['--text', '--text-2', '--muted'].every((t) => contrast(W(t), over(W('--accent'), a, W(sf))) >= 4.5));
    while (softA > SOFT_MIN && !mutedOk(softA)) softA = Math.round((softA - 0.01) * 100) / 100;
    // 9 (and on the field mat, where exported sheets draw control outlines)
    push('--border-input', (c) => [...SURF5, '--field-bg', '--field-tile'].every((sf) => contrast(c, W(sf)) >= 3), away, 'border');
    // 10
    const tb = W('--titlebar-bg');
    const tbh = W('--titlebar-hover');
    push('--titlebar-text', (c) => contrast(c, tb) >= 4.5 && contrast(c, tbh) >= 4.5, away, 'text');
    push('--titlebar-muted', (c) => contrast(c, tb) >= 4.5, away, 'text');
    push('--titlebar-text-dim', (c) => contrast(c, tb) >= 4.5, away, 'text');
  };
  textRows();

  // 11 primary buttons
  const btnOk = (c: Rgb) => contrast(c, btnText) >= 4.5;
  const btnAway = btnLight ? -1 : 1;
  push('--btn-primary-bg', btnOk, btnAway, 'button text');
  mirror('--btn-primary-hover', '--btn-primary-bg', btnOk, 'button text');
  push('--btn-primary-hover', btnOk, btnAway, 'button text');

  // 14 safety net: fixed colors on the derived surfaces
  const STATUS = ['--go', '--stop', '--warn'];
  const SERIES = Object.keys(fixed).filter((k) => k.startsWith('--series-'));
  const ROUTE = Object.keys(fixed).filter((k) => k.startsWith('--route-') || k.startsWith('--pose-'));
  const fixedOk = (k: string) => (c: Rgb) => {
    // status text on the surface (and on --bg under the glow), and on its own tint over the four
    const statusBacks = k === '--bg' ? [c, tint('--bg-glow', c)] : [c];
    if (SURF5.includes(k) && statusBacks.some((b) => STATUS.some((st) => contrast(fixedRgb(st).rgb, b) < 4.5))) return false;
    if (FOUR.includes(k)) {
      for (const st of STATUS) {
        const soft = fixedRgb(`${st}-soft`);
        if (contrast(fixedRgb(st).rgb, over(soft.rgb, soft.a ?? 1, c)) < 4.5) return false;
      }
    }
    // graph lines (3:1) and route and pose colors (4.5:1, they are info-box text too)
    if (LINE_BACKS.includes(k)) {
      if (SERIES.some((sr) => contrast(fixedRgb(sr).rgb, c) < 3)) return false;
      if (ROUTE.some((rt) => contrast(fixedRgb(rt).rgb, c) < 4.5)) return false;
    }
    return true;
  };
  let moved = false;
  for (const k of [...SURF5, '--field-bg', '--field-tile']) {
    const before = toHex(W(k));
    push(k, fixedOk(k), mode === 'dark' ? -1 : 1, 'surface');
    if (toHex(W(k)) !== before) moved = true;
  }
  if (moved) textRows();

  // ------------------------------------------------------------------ write
  const vars: Record<string, string> = {};
  const accentTextHex = toHex(accentText);
  for (const t of THEME_TOKENS) {
    const k = t.name;
    switch (t.cls) {
      case 'ink':
        vars[k] = toHex(k === '--card-head-text' ? headText : k === '--btn-primary-text' ? btnText : accentText);
        break;
      case 'shadow':
        vars[k] = ref[k].replace(RGBA_ANY, (_m, r, g, b, a) => rgba(written(ladderP([+r, +g, +b])), +a));
        break;
      case 'icon':
        vars[k] = iconCheck(accentTextHex);
        break;
      case 'mark':
        vars[k] = ''; // keeps the token order; set after the title bar colors (row 13)
        break;
      case 'AS':
        if (k !== '--accent' && k !== '--accent-strong' && k !== '--info') {
          vars[k] = rgba(W('--accent'), k === '--accent-soft' ? softA : alpha[k]);
          break;
        }
        vars[k] = toHex(W(k));
        break;
      default:
        vars[k] = k in alpha ? rgba(W(k), alpha[k]) : toHex(W(k));
    }
  }
  const titleBar = { bg: vars['--titlebar-bg'], text: vars['--titlebar-text'], dim: vars['--titlebar-text-dim'], hover: vars['--titlebar-hover'] };
  // 13
  vars['--titlebar-mark'] = titlebarAccent(accentHex, mode, titleBar);

  // ------------------------------------------------------------------ report
  const ROLE: Record<string, Adjustment['role']> = {
    '--card-head-bg': 'primary',
    '--card-head-bg-active': 'primary',
    '--tabstrip-bg': 'primary',
    '--btn-primary-bg': 'accent',
    '--btn-primary-hover': 'accent',
  };
  const internal: Adjustment[] = [];
  for (const [k, from] of Object.entries(original)) {
    if (k === '--iris' || k === '--iris-deep') continue; // copies
    const to = toHex(W(k));
    if (to === from) continue;
    internal.push({ token: k, mode, from, to, role: ROLE[k] ?? null, reason: reasons[k] ?? 'surface', deltaE: oklabDistance(parseHex(from) as Rgb, parseHex(to) as Rgb) });
  }
  if (softA !== alpha['--accent-soft']) {
    const c = W('--accent');
    internal.push({ token: '--accent-soft', mode, from: rgba(c, alpha['--accent-soft']), to: rgba(c, softA), role: null, reason: 'text', deltaE: 0 });
  }
  const adjusted = internal.filter((a) => (a.token === '--card-head-bg' || a.token === '--btn-primary-bg') && a.deltaE >= VISIBLE_DELTA_E);

  const lookalike: DerivedTheme['lookalike'] = [];
  for (const st of ['go', 'stop', 'warn'] as const) {
    const btn = oklabDistance(parseHex(vars['--btn-primary-bg']) as Rgb, fixedRgb(`--${st}-btn`).rgb);
    const acc = oklabDistance(parseHex(vars['--accent']) as Rgb, fixedRgb(`--${st}`).rgb);
    if (btn < LOOKALIKE_DELTA_E || acc < LOOKALIKE_DELTA_E) lookalike.push(st);
  }

  return { mode, vars, adjusted, internal, lookalike, titleBar, inks: { paper: toHex(paper), ink: toHex(ink) } };
}

// ------------------------------------------------------------------------------------------------ CSS and previews

/** The selector of each mode's block: above brand.css's :root[data-theme=...] (one more attribute). */
export const THEME_SELECTORS: Record<ThemeMode, string> = {
  dark: ":root[data-theme='dark'][data-theme-colors]",
  light: ":root[data-theme='light'][data-theme-colors]",
};

/**
 * Both mode blocks as CSS for the <style id="kinetic-theme"> element (section 2.6), so switching dark and light needs no
 * re-derivation.  '' for the default (Iris / Iris) and for null: then nothing is written and brand.css applies as is.
 * '' for Graphite too: brand.css holds its blocks.
 */
export function themeCss(input: ThemeInput | null): string {
  if (!input || isDefaultInput(input) || input.fixed) return '';
  return (['dark', 'light'] as const)
    .map((mode) => {
      const vars = deriveTheme(input, mode).vars;
      const body = Object.entries(vars)
        .map(([k, v]) => `  ${k}: ${v};`)
        .join('\n');
      return `${THEME_SELECTORS[mode]} {\n${body}\n}`;
    })
    .join('\n');
}

/** The value of <html data-theme-colors>: the two hexes without '#' ("6b4a94-237f86"), or 'graphite'. */
export function themeColorsAttr(input: ThemeInput): string {
  if (input.fixed) return GRAPHITE_THEME_ID;
  return `${inputHex(input.primary).slice(1)}-${inputHex(input.accent).slice(1)}`;
}

export interface Swatch {
  bg: string;
  fg: string;
  ratio: number;
}

const swatch = (bg: string, fg: string): Swatch => ({ bg, fg, ratio: contrast(parseHex(bg) as Rgb, parseHex(fg) as Rgb) });

/** Swatches for the Settings preview chips: the title bar, the tab strip, a primary button, and a link on a panel. */
export function previewSwatches(input: ThemeInput): Record<ThemeMode, { head: Swatch; strip: Swatch; button: Swatch; link: Swatch }> {
  const one = (mode: ThemeMode) => {
    const v = deriveTheme(input, mode).vars;
    return {
      head: swatch(v['--card-head-bg'], v['--card-head-text']),
      strip: swatch(v['--tabstrip-bg'], v['--tab-text']),
      button: swatch(v['--btn-primary-bg'], v['--btn-primary-text']),
      link: swatch(v['--panel'], v['--accent']),
    };
  };
  return { dark: one('dark'), light: one('light') };
}

/** The Iris title bar palette of a mode (TITLEBAR_COLORS), in DerivedTheme['titleBar'] form. */
export function defaultTitleBar(mode: ThemeMode): DerivedTheme['titleBar'] {
  const p = TITLEBAR_COLORS[mode];
  return { bg: p.bg, text: p.text, dim: p.dim, hover: p.hover };
}

const graphiteCache: Partial<Record<ThemeMode, DerivedTheme>> = {};

/**
 * Graphite in DerivedTheme form: the brand.css values (GRAPHITE_TOKENS), nothing adjusted, no look-alikes, and its own
 * title bar.  Its --titlebar-mark is Iris Light in dark and Iris in light (at least 3:1 on the bar and its hover fill).
 */
export function graphiteTheme(mode: ThemeMode): DerivedTheme {
  const m: ThemeMode = mode === 'light' ? 'light' : 'dark';
  const vars = GRAPHITE_TOKENS[m];
  return (graphiteCache[m] ??= {
    mode: m,
    vars: { ...vars },
    adjusted: [],
    internal: [],
    lookalike: [],
    titleBar: { bg: vars['--titlebar-bg'], text: vars['--titlebar-text'], dim: vars['--titlebar-text-dim'], hover: vars['--titlebar-hover'] },
    inks: { ...GRAPHITE_INKS[m] },
  });
}
