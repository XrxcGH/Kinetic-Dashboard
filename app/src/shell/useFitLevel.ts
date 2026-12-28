import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * How far the in-flow parts of `el` reach past its content box, in CSS px with sub-pixel precision (0 when they fit).
 * scrollWidth alone misses two cases: it is a whole number (a part 1.2 px past the edge reads as 1 px, inside the
 * 1 px tolerance), and on a box that does not scroll it leaves out the end padding, so a grid or flex bar can push a
 * part through its padding and past the window edge before scrollWidth grows.  Absolutely placed parts (popovers,
 * screen-reader text) are left out; a UI scale (CSS zoom) is taken out by the ratio of the drawn to the layout width.
 */
export function overflowPx(el: HTMLElement): number {
  const box = el.getBoundingClientRect();
  if (!el.offsetWidth || box.width <= 0) return 0;
  const z = box.width / el.offsetWidth;
  const s = getComputedStyle(el);
  const inLeft = box.left + (parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft)) * z;
  const inRight = box.right - (parseFloat(s.borderRightWidth) + parseFloat(s.paddingRight)) * z;
  let over = 0;
  for (const child of el.children) {
    const cs = getComputedStyle(child);
    if (cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none') continue;
    const r = child.getBoundingClientRect();
    if (r.width <= 0) continue;
    over = Math.max(over, r.right - inRight, inLeft - r.left);
  }
  return over / z;
}

/**
 * True when the bar's parts do not fit: wider than the bar, or reaching into its padding by more than half a pixel.  A
 * part that may shrink and clips what is in it (marked data-fit) counts too when it cuts something off.
 */
export function overflows(el: HTMLElement): boolean {
  if (el.scrollWidth > el.clientWidth + 1 || overflowPx(el) > 0.5) return true;
  return [...el.querySelectorAll<HTMLElement>('[data-fit]')].some((p) => p.scrollWidth > p.clientWidth + 1);
}

/**
 * Fits a one-line bar to its width by levels instead of by clipping.  Level 0 shows everything; each higher level
 * is a more compact form that the component renders (shorter text, a detail moved into a popover).  After every
 * render the bar is measured and, while its content is wider than the bar, the level goes up one step.  When the
 * bar's width or `contentKey` (what is shown: names, states) changes, it starts again from level 0, so a wider
 * window gets the full form back (a content change while the focus is on the bar, or while `hold` is set, only steps
 * further, so a focused part is not re-mounted).  Changes inside the bar that are not in `contentKey` (a timer, a
 * reading) are watched too and step further when they no longer fit.  The steps run in layout effects, before the
 * browser paints, so nothing flickers.
 *
 * It measures the bar itself (overflows(): scrollWidth, and its parts against its content box to the sub-pixel), so
 * it works for any team's robot and OpMode names, in any UI scale (page zoom in the desktop app, CSS zoom in a
 * browser), where a @media breakpoint would guess.
 * The bar's parts must not shrink below their content on levels under `max`, or the overflow would not show, unless they
 * are marked data-fit.
 */
export function useFitLevel(ref: RefObject<HTMLElement | null>, max: number, contentKey: string, hold = false): number {
  const [level, setLevel] = useState(0);
  const [width, setWidth] = useState(0);
  const [fonts, setFonts] = useState(0);
  const [grew, setGrew] = useState(0);
  const sizeRef = useRef('');
  const contentRef = useRef('');
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth(Math.round(w));
    });
    ro.observe(el);
    // A part that changes on its own (a timer, a reading, a chip that appears later) can outgrow the bar without a
    // new contentKey: after any change inside the bar, check once and step further if it no longer fits.
    const mo = new MutationObserver(() => {
      if (levelRef.current < max && overflows(el)) setGrew((n) => n + 1);
    });
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    // Text widths change once the web fonts arrive (and again if a face loads later).
    const bump = () => {
      if (alive) setFonts((n) => n + 1);
    };
    document.fonts?.ready.then(bump).catch(() => {
      /* measured again on the next resize */
    });
    document.fonts?.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      ro.disconnect();
      mo.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', bump);
    };
  }, [ref, max]);

  const sizeKey = `${width}|${fonts}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resized = sizeRef.current !== sizeKey;
    const changed = contentRef.current !== contentKey;
    sizeRef.current = sizeKey;
    contentRef.current = contentKey;
    // Starting again from the full form re-mounts the parts that give way, so while the focus is on the bar (or the
    // caller holds it, e.g. with a popover open) a content change only steps further; the next resize starts over.
    const focused = !!document.activeElement && document.activeElement !== el && el.contains(document.activeElement);
    if ((resized || (changed && !hold && !focused)) && level !== 0) {
      setLevel(0);
      return;
    }
    if (level < max && overflows(el)) setLevel(level + 1);
  }, [sizeKey, contentKey, hold, grew, level, max, ref]);

  return level;
}
