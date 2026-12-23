// Which parts of a card have more below their bottom edge.  WidgetFrame.tsx says so on the card ("More below"), and
// components/panelKit.css fades the edge of each such part ([data-more-below]) while the layout is locked.

/** Less than this below the edge is padding, not content. */
const MORE_BELOW_PX = 6;
/** A shorter part is a field or a caption, not a part of the card that was cut. */
const MIN_PART_PX = 48;
/** Lists that scroll at any size: making the card taller never shows the end of them. */
const LISTS = '.bw-log, .bw-telemetry, .bw-list, .bw-alert-list, [data-scroll-list]';
/** How long changes inside the card collect before its parts are looked up again. */
const RESCAN_MS = 250;

/** The parts of a card that scroll up and down, except lists that scroll at any size. */
export function scrollParts(card: HTMLElement): HTMLElement[] {
  return Array.from(card.querySelectorAll<HTMLElement>('*')).filter(
    (el) => /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) && el.tagName !== 'TEXTAREA' && !el.closest(LISTS),
  );
}

export function hasMoreBelow(el: HTMLElement): boolean {
  return el.clientHeight >= MIN_PART_PX && el.scrollHeight - el.clientHeight - el.scrollTop > MORE_BELOW_PX;
}

/**
 * Calls `onChange` when a card starts or stops having a part with more below, and marks each such part with
 * data-more-below.  Watched with observers and the scroll event, so a card at rest costs nothing.  Returns the stop.
 */
export function watchMoreBelow(card: HTMLElement, onChange: (more: boolean) => void): () => void {
  let parts: HTMLElement[] = [];
  let timer: number | undefined;
  const check = () => {
    let more = false;
    for (const el of parts) {
      const below = hasMoreBelow(el);
      if (el.hasAttribute('data-more-below') !== below) el.toggleAttribute('data-more-below', below);
      more ||= below;
    }
    onChange(more);
  };
  const ro = new ResizeObserver((entries) => {
    check();
    // A card that changes size may scroll in another part (a tuner puts its numbers beside the graph when wide).
    if (entries.some((e) => e.target === card)) rescanSoon();
  });
  const scan = () => {
    timer = undefined;
    const next = scrollParts(card);
    for (const el of parts) if (!next.includes(el)) el.removeAttribute('data-more-below');
    parts = next;
    const watched = new Set<Element>(parts.flatMap((el) => [el, ...Array.from(el.children)]));
    for (const el of seen) if (!watched.has(el)) ro.unobserve(el);
    for (const el of watched) if (!seen.has(el)) ro.observe(el);
    seen = watched;
    check();
  };
  let seen = new Set<Element>();
  const rescanSoon = () => {
    timer ??= window.setTimeout(scan, RESCAN_MS);
  };
  const mo = new MutationObserver((changes) => {
    // A list that fills up by itself (a log) has no part to look up.
    if (changes.some((c) => !(c.target as Element).closest(LISTS))) rescanSoon();
  });
  mo.observe(card, { childList: true, subtree: true });
  card.addEventListener('scroll', check, { capture: true, passive: true });
  ro.observe(card);
  scan();
  return () => {
    clearTimeout(timer);
    mo.disconnect();
    ro.disconnect();
    card.removeEventListener('scroll', check, { capture: true });
  };
}