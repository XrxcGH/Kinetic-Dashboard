// A running age, "0:20", from a performance.now() time.  All of them share one timer, and only this text renders each
// second: not the card or the bar around it.
import { useSyncExternalStore } from 'react';
import { formatAge } from '../lib/format';

const readers = new Set<() => void>();
let timer: number | null = null;

function subscribe(cb: () => void): () => void {
  readers.add(cb);
  timer ??= window.setInterval(() => {
    for (const r of readers) r();
  }, 1000);
  return () => {
    readers.delete(cb);
    if (readers.size || timer == null) return;
    window.clearInterval(timer);
    timer = null;
  };
}

/** The time since `since` (performance.now() ms), as "0:20" or "1:02:05". */
export function Age({ since }: { since: number }) {
  return <>{useSyncExternalStore(subscribe, () => formatAge(performance.now() - since))}</>;
}
