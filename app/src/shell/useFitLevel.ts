import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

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
 * It measures the bar itself (scrollWidth against clientWidth), so it works for any team's robot and OpMode names,
 * in any UI scale (page zoom in the desktop app, CSS zoom in a browser), where a @media breakpoint would guess.
 * The bar's parts must not shrink below their content on levels under `max`, or the overflow would not show.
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
      if (levelRef.current < max && el.scrollWidth > el.clientWidth + 1) setGrew((n) => n + 1);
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
    if (level < max && el.scrollWidth > el.clientWidth + 1) setLevel(level + 1);
  }, [sizeKey, contentKey, hold, grew, level, max, ref]);

  return level;
}
