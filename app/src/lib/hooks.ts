// Small React hooks shared by widgets and pages.
import { useEffect, useRef } from 'react';

/** Calls cb about every `ms` while mounted (setInterval with the latest callback). */
export function useInterval(cb: () => void, ms: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (ms == null) return;
    const id = window.setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
