// The startup screen (#boot in index.html): the Kinetic wordmark and the Groundwork line while the app loads.  It
// sits over the window (under the title bar strip) and never takes input.
//   holdBoot()     before the first render: gives it the window color the pre-paint style chose (any theme), so the
//                  shell mounting under it never shows through half-built
//   dismissBoot()  once the shell has mounted: fades it out (--dur, 180 ms) and removes it; under reduced motion it
//                  goes at once.  Safe to call twice (StrictMode runs effects twice in development).
const BOOT_ID = 'boot';
/** Removed even if transitionend never comes (a hidden window does not run transitions). */
const REMOVE_AFTER_MS = 600;

export function holdBoot(doc: Document = document): void {
  const el = doc.getElementById(BOOT_ID);
  if (!el) return;
  const bg = getComputedStyle(doc.documentElement).backgroundColor;
  if (bg) el.style.backgroundColor = bg;
}

export function dismissBoot(doc: Document = document): void {
  const el = doc.getElementById(BOOT_ID);
  if (!el || el.dataset.state === 'leaving') return;
  el.dataset.state = 'leaving';
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) {
    el.remove();
    return;
  }
  el.addEventListener('transitionend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), REMOVE_AFTER_MS);
  // The next frame, so the class change is a transition from opacity 1.
  requestAnimationFrame(() => el.classList.add('is-leaving'));
}
