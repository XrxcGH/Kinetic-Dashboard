// A page that gets shorter while it is scrolled to its end moves down in the window: the browser has nothing left to
// scroll to.  With INIT, START, or STOP on the page, that takes the button away from under the pointer.  So free room
// at the end of the page (theme/page.css, --page-keep) takes the place of what went away, until the person scrolls up.
import { useEffect, type RefObject } from 'react';
import { cssZoomFactor } from '../lib/uiScale';

const BUTTONS = '.op-keep, .ds-btn, .btn.stop';

/** `page`: the page's id; each page starts without free room. */
export function useKeepScroll(ref: RefObject<HTMLElement | null>, page: string): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let top = el.scrollTop;
    let height = el.scrollHeight;
    let keep = 0;
    /** Free room after the page's own box (its content can be longer than that), down to the lower edge of the window at `top`. */
    const makeRoom = () => {
      const own = el.lastElementChild;
      const end = own ? (own.getBoundingClientRect().bottom - el.getBoundingClientRect().top) / cssZoomFactor() + el.scrollTop : 0;
      keep = Math.max(0, Math.ceil(top + el.clientHeight - parseFloat(getComputedStyle(el).paddingBottom) - end));
      el.style.setProperty('--page-keep', `${keep}px`);
    };
    const check = () => {
      const now = el.scrollTop;
      const atEnd = now >= el.scrollHeight - el.clientHeight - 1;
      if (atEnd && now < top && el.scrollHeight < height && el.querySelector(BUTTONS)) {
        makeRoom();
        el.scrollTop = top;
      } else {
        top = now;
        if (keep) makeRoom();
      }
      height = el.scrollHeight;
    };
    const ro = new ResizeObserver(check);
    // Two levels: a page can have the height of the window while its content is longer.
    const watch = () => el.querySelectorAll(':scope > *, :scope > * > *').forEach((c) => ro.observe(c));
    watch();
    const mo = new MutationObserver(watch); // the page replaces its "Loading"
    mo.observe(el, { childList: true, subtree: true });
    el.addEventListener('scroll', check, { passive: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener('scroll', check);
    };
  }, [ref, page]);
}
