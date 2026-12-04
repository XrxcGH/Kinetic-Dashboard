// The element's layout size in CSS px (clientWidth / clientHeight), kept current with a ResizeObserver.  Not lib/canvas
// useElementSize (getBoundingClientRect): in a plain browser the UI scale is CSS `zoom` on <html>, and there the
// bounding box is the zoomed size, so a chart drawn at that width sticks out of its card and a layout switch picks
// the wide layout too early.  clientWidth stays in the element's own CSS px at every scale.
// The ref is a callback ref: the observer attaches whenever the element mounts or is replaced, also after the first
// render (a component that shows a state first and its box later), and the size goes back to 0x0 while there is none.
import { useLayoutEffect, useState } from 'react';

export interface BoxSize {
  width: number;
  height: number;
}

const NO_BOX: BoxSize = { width: 0, height: 0 };

export function useBoxSize<T extends HTMLElement = HTMLDivElement>(): [(el: T | null) => void, BoxSize] {
  // The element itself is state: a new element re-renders, and the effect below moves the observer to it.
  const [el, setEl] = useState<T | null>(null);
  const [size, setSize] = useState<BoxSize>(NO_BOX);
  useLayoutEffect(() => {
    if (!el) {
      setSize(NO_BOX);
      return;
    }
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, size];
}
