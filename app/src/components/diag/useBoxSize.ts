// The element's layout size in CSS px (clientWidth / clientHeight), kept current with a ResizeObserver.  Not lib/canvas
// useElementSize (getBoundingClientRect): in a plain browser the UI scale is CSS `zoom` on <html>, and there the
// bounding box is the zoomed size, so a chart drawn at that width sticks out of its card and a layout switch picks
// the wide layout too early.  clientWidth stays in the element's own CSS px at every scale.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export function useBoxSize<T extends HTMLElement = HTMLDivElement>(): [RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}
