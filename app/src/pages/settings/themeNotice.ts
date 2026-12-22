// The sentences of the Settings Theme card (THEME-SPEC sections 4.3 and 4.4): the adjusted-for-contrast notice of a
// custom theme, and the status look-alike note.  Pure (no React, no DOM), so a node test checks the wording.
import { parseHex, toOklch, type Rgb } from '../../../shared/colorMath.ts';

export type NoticeMode = 'dark' | 'light';

/** The parts of a theme engine Adjustment the notice reads (lib/themeEngine.ts). */
export interface NoticeAdjustment {
  token: string;
  mode: NoticeMode;
  from: string;
  to: string;
  role: 'primary' | 'accent' | null;
}

export const MODE_NAME: Record<NoticeMode, string> = { dark: 'dark mode', light: 'light mode' };

/** What an anchored token colors, as the subject of the sentence ("title bars use #6a7744"). */
const WHAT: Record<string, string> = {
  '--card-head-bg': 'title bars',
  '--btn-primary-bg': 'primary buttons',
};

/** Said once after the adjustment sentences. */
export const NOTICE_TAIL = 'Links and focus rings always use a shade of the accent that reads on each mode.';

function lightness(hex: string): number | null {
  const c = parseHex(hex);
  return c ? toOklch(c as Rgb)[0] : null;
}

/**
 * One sentence for an adjustment, for example "Primary in light mode: title bars use #6a7744, a little darker than #73804d,
 * so their text stays readable."  `userHex` is the color the user chose for that role: the sentence names it when the
 * engine started from it exactly, and says "your color" otherwise.  null for an adjustment the notice does not show.
 */
export function adjustmentSentence(a: NoticeAdjustment, userHex: string): string | null {
  const what = WHAT[a.token];
  if (!what || !a.role) return null;
  const lf = lightness(a.from);
  const lt = lightness(a.to);
  if (lf == null || lt == null) return null;
  const dir = lt < lf ? 'darker' : 'lighter';
  const from = a.from.toLowerCase();
  const ref = from === userHex.toLowerCase() ? from : 'your color';
  const role = a.role === 'primary' ? 'Primary' : 'Accent';
  return `${role} in ${MODE_NAME[a.mode]}: ${what} use ${a.to.toLowerCase()}, a little ${dir} than ${ref}, so their text stays readable.`;
}

/**
 * The whole notice: one sentence per shown adjustment (dark first, then light, primary before accent), then the tail
 * once.  [] when nothing the user would notice moved.
 */
export function adjustmentNotice(adjusted: readonly NoticeAdjustment[], colors: { primary: string; accent: string }): string[] {
  const order = (a: NoticeAdjustment) => (a.mode === 'dark' ? 0 : 2) + (a.role === 'primary' ? 0 : 1);
  const out: string[] = [];
  for (const a of [...adjusted].sort((x, y) => order(x) - order(y))) {
    const s = adjustmentSentence(a, a.role === 'accent' ? colors.accent : colors.primary);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.length ? [...out, NOTICE_TAIL] : [];
}

export type Lookalike = 'go' | 'stop' | 'warn';

const STATUS_NAME: Record<Lookalike, string> = { go: 'Go', stop: 'Stop', warn: 'warning' };

/** "In light mode, this accent looks like the warning color. Status buttons and chips keep their icons and labels, so they stay clear." */
export function lookalikeSentence(mode: NoticeMode, status: Lookalike): string {
  return `In ${MODE_NAME[mode]}, this accent looks like the ${STATUS_NAME[status]} color. Status buttons and chips keep their icons and labels, so they stay clear.`;
}

/** One sentence per status the theme looks like in this mode, in go, stop, warn order. */
export function lookalikeNotes(mode: NoticeMode, lookalike: readonly Lookalike[]): string[] {
  return (['go', 'stop', 'warn'] as const).filter((s) => lookalike.includes(s)).map((s) => lookalikeSentence(mode, s));
}

/** The gallery card's accessible name (THEME-SPEC 4.2). */
export function presetCardName(p: { id: string; name: string; primaryName: string; accentName: string }): string {
  const name = p.id === 'iris' ? `${p.name}, the default` : p.name;
  return `${name}: ${p.primaryName} primary and ${p.accentName} accent`;
}

/** The Custom card's accessible name: its colors, or an invitation when the custom slot is empty. */
export function customCardName(slot: { primary: string; accent: string; linkAccent: boolean }): string {
  if (!slot.primary) return 'Custom: choose your own colors';
  const accent = slot.linkAccent || !slot.accent ? slot.primary : slot.accent;
  return `Custom: ${slot.primary} primary and ${accent} accent`;
}
