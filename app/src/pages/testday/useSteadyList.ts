// Keeps the Test Day list still under the pointer.  A message below the page makes the list's scroll box shorter and then
// taller again.  At the end of the list, the taller box would scroll it back, and every step would move; instead the end
// gets as much room until somebody scrolls away.  Also measures the progress card, which stays on top of the list, so
// that a step or a title that is scrolled to never ends up behind it (--td-top in list.css and step-card.css).
import { useEffect, type RefObject } from 'react';

export function useSteadyList(main: RefObject<HTMLElement | null>, end: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const room = end.current;
    const own = main.current;
    if (!on || !room || !own) return;
    // The list scrolls in its own box, or in a narrow window with the page.
    const boxes = [own, own.closest<HTMLElement>('.page')].filter((b): b is HTMLElement => !!b);
    const tops = new Map(boxes.map((b) => [b, b.scrollTop]));
    const heights = new Map(boxes.map((b) => [b, b.clientHeight]));
    let windowHeight = window.innerHeight;
    /** The room at the end with which `top` is just possible. */
    const roomFor = (box: HTMLElement, top: number) => Math.max(0, Math.ceil(top + box.clientHeight - (box.scrollHeight - room.offsetHeight)));
    const scrolls = (box: HTMLElement) => /auto|scroll/.test(getComputedStyle(box).overflowY) && box.clientHeight > 0;
    const onScroll = (e: Event) => {
      const box = e.currentTarget as HTMLElement;
      if (box.clientHeight !== heights.get(box)) return; // the browser moved it, because the box changed: see below
      tops.set(box, box.scrollTop);
      if (room.offsetHeight > 0) room.style.height = `${Math.min(room.offsetHeight, roomFor(box, box.scrollTop))}px`;
    };
    const card = own.querySelector<HTMLElement>('.testday-progress');
    const sizes = new ResizeObserver((entries) => {
      if (card) own.style.setProperty('--td-top', `${card.offsetHeight}px`);
      const resized = window.innerHeight !== windowHeight;
      windowHeight = window.innerHeight;
      for (const { target } of entries) {
        const box = target as HTMLElement;
        const top = tops.get(box);
        if (top === undefined || !scrolls(box)) continue;
        heights.set(box, box.clientHeight);
        if (resized) room.style.height = '';
        else if (roomFor(box, top) > room.offsetHeight) room.style.height = `${roomFor(box, top)}px`;
        if (!resized && box.scrollTop < top) box.scrollTop = top;
        tops.set(box, box.scrollTop);
      }
    });
    for (const b of boxes) {
      b.addEventListener('scroll', onScroll, { passive: true });
      sizes.observe(b);
    }
    if (card) sizes.observe(card);
    return () => {
      sizes.disconnect();
      for (const b of boxes) b.removeEventListener('scroll', onScroll);
    };
  }, [on]);
}
