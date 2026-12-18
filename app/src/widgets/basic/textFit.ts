// Fitting text into a widget: a quick width estimate, the font size for one line (snapped to the display steps), real
// measurements with the app's faces (cached until a web font loads), and the best font size for text that may wrap.
// Re-exported by common.tsx.
import { useSyncExternalStore } from 'react';
import { cssVar } from '../../lib/theme';

/** Estimated width of one line of text in em (0.6 em per character in the mono face; a per-glyph guess otherwise). */
export function emWidth(text: string, mono = false): number {
  if (mono) return text.length * 0.6;
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') w += 0.28;
    else if (/[A-Z0-9mwMW@#%&✓✕]/.test(ch)) w += 0.69;
    else if (/[iljtfI.,:;'|!·]/.test(ch)) w += 0.32;
    else w += 0.57;
  }
  return w;
}

/**
 * Display sizes (px) for big live numbers.  A size fitted to the card snaps down to the largest step that fits, so
 * similar cards show the same size instead of a slightly different one each.
 */
export const DISPLAY_STEPS = [18, 24, 32, 44, 60, 80] as const;

/**
 * `px` snapped down to the largest display step at or under it.  Under the smallest step the size stays as it is (it
 * is body-sized text already), and over the largest it keeps fitting (a Large text card on a big card keeps growing).
 */
export function displayStep(px: number): number {
  const top = DISPLAY_STEPS[DISPLAY_STEPS.length - 1];
  if (!(px >= DISPLAY_STEPS[0]) || px > top) return px;
  let step: number = DISPLAY_STEPS[0];
  for (const s of DISPLAY_STEPS) if (s <= px) step = s;
  return step;
}

/**
 * Font size (px) for a line that is `em` wide (in em) inside w x h; `line` is the line height as a multiple.  The size
 * snaps down to a display step (displayStep), so it never grows past what fits.
 */
export function fitSize(w: number, h: number, em: number, min = 11, max = 160, line = 1.2): number {
  return displayStep(Math.max(min, Math.min(max, (w * 0.96) / Math.max(em, 0.5), h / line)));
}

// ------------------------------------------------------------------------------------------------ measuring text

/** The three faces of the app, by their CSS token. */
export type Face = 'head' | 'ui' | 'mono';
const FACE_VAR: Record<Face, string> = { head: '--font-head', ui: '--font-ui', mono: '--font-mono' };
const FACE_FALLBACK: Record<Face, string> = {
  head: "Archivo, Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
  ui: "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, 'Helvetica Neue', sans-serif",
  mono: "'Spline Sans Mono', Consolas, 'SF Mono', Menlo, monospace",
};
const emCache = new Map<string, number>();
const familyCache = new Map<Face, string>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
let fontsVersion = 0;
const fontListeners = new Set<() => void>();

/** A web font finished loading: measurements taken with a fallback face are stale. */
function fontsChanged() {
  emCache.clear();
  familyCache.clear();
  fontsVersion++;
  fontListeners.forEach((l) => l());
}
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener?.('loadingdone', fontsChanged);
  void document.fonts.ready?.then(fontsChanged);
}
function subscribeFonts(l: () => void) {
  fontListeners.add(l);
  return () => {
    fontListeners.delete(l);
  };
}

/** Re-renders the caller when a web font finished loading (call it in components that use measureEm). */
export function useFontsVersion(): number {
  return useSyncExternalStore(subscribeFonts, () => fontsVersion);
}

/**
 * Width of one line of `text` in em, measured with the real face (Archivo, Inter, or Spline Sans Mono) at `weight`,
 * plus `letterSpacing` em per character.  Cached; the cache empties when a web font loads (see useFontsVersion).
 */
export function measureEm(text: string, face: Face = 'ui', weight = 400, letterSpacing = 0): number {
  const key = `${face}|${weight}|${letterSpacing}|${text}`;
  const hit = emCache.get(key);
  if (hit !== undefined) return hit;
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  let em: number;
  if (measureCtx) {
    let family = familyCache.get(face);
    if (family === undefined) {
      family = cssVar(FACE_VAR[face]) || FACE_FALLBACK[face];
      familyCache.set(face, family);
    }
    measureCtx.font = `${weight} 100px ${family}`;
    em = measureCtx.measureText(text).width / 100;
  } else {
    em = emWidth(text, face === 'mono');
  }
  em += letterSpacing * [...text].length;
  // Live text values pass through here too: keep the cache bounded.
  if (emCache.size > 2000) emCache.clear();
  emCache.set(key, em);
  return em;
}

export interface WrapFit {
  /** Largest font (px) that fits; below `min` means the text does not fit even when wrapped. */
  font: number;
  lines: number;
}

/**
 * Largest font (px) for `text` in a box `width` x `height` px when it may wrap at spaces.  `extraW` is the width (in
 * em) beside every line (an icon and its gap), `extraH` the height (in em) above the lines (an icon), and `lineH` the
 * line height.  One line wins unless wrapping makes the text more than 15 % larger.  The line count assumes the same
 * greedy breaking the browser does; at the returned size the real line is never narrower than the one assumed.
 */
export function fitWrapped(
  text: string,
  opts: { face: Face; weight: number; letterSpacing?: number; width: number; height: number; extraW?: number; extraH?: number; lineH?: number; max?: number },
): WrapFit {
  const { face, weight, letterSpacing = 0, width, height, extraW = 0, extraH = 0, lineH = 1.2, max = 160 } = opts;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) words.push(text || ' ');
  const wEm = words.map((w) => measureEm(w, face, weight, letterSpacing));
  const space = measureEm(' ', face, weight, letterSpacing);
  const longest = Math.max(...wEm);
  const greedy = (limit: number) => {
    let n = 1;
    let line = wEm[0];
    for (let j = 1; j < wEm.length; j++) {
      if (line + space + wEm[j] <= limit + 1e-6) line += space + wEm[j];
      else {
        n++;
        line = wEm[j];
      }
    }
    return n;
  };
  // Candidate line widths: every run of consecutive words (a short label has only a few).
  const cands = new Set<number>();
  if (wEm.length > 16) {
    cands.add(wEm.reduce((a, b) => a + b, 0) + space * (wEm.length - 1));
    cands.add(longest);
  } else {
    for (let i = 0; i < wEm.length; i++) {
      let run = 0;
      for (let j = i; j < wEm.length; j++) {
        run += (j > i ? space : 0) + wEm[j];
        if (run >= longest) cands.add(run);
      }
    }
  }
  let best: WrapFit = { font: 0, lines: 1 };
  let bestScore = -1;
  for (const w of cands) {
    const lines = greedy(w);
    const font = Math.min(max, width / Math.max(w + extraW, 0.5), height / (lines * lineH + extraH));
    const score = font * (lines === 1 ? 1.15 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = { font, lines };
    }
  }
  return best;
}
