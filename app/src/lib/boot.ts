// The startup screen (#boot in index.html): the Kinetic mark swinging about the setpoint of a step-response plot, with
// "Kinetic" under it and the footer "Kinetic by Groundwork Robotics", while the app loads.  It sits over the window
// (under the title bar strip) and never takes input.
//   holdBoot()     before the first render: gives it the window color the pre-paint style chose (any theme), so the
//                  shell mounting under it never shows through half-built
//   dismissBoot()  once the shell has mounted: stops the swing where it is and eases the mark onto the logo (the
//                  setpoint) while the screen fades out (--dur, 180 ms), then removes it.  It never waits for the
//                  animation.  Under reduced motion (nothing moves) it goes at once.  Safe to call twice (StrictMode
//                  runs effects twice in development).
import { MARK_JOINS_PATH, MARK_PATH } from '../components/brand/markGeometry.ts';

const BOOT_ID = 'boot';
/** Removed even if transitionend never comes (a hidden window does not run transitions). */
const REMOVE_AFTER_MS = 600;
/** The swinging parts and the logo each one settles onto. */
const SETTLE: ReadonlyArray<readonly [string, string]> = [
  ['.boot-trace', MARK_PATH],
  ['.boot-joins', MARK_JOINS_PATH],
];

export function holdBoot(doc: Document = document): void {
  const el = doc.getElementById(BOOT_ID);
  if (!el) return;
  const bg = getComputedStyle(doc.documentElement).backgroundColor;
  if (bg) el.style.backgroundColor = bg;
}

/**
 * Freezes each swinging part at its current frame (the CSS animation stops with .is-ready), so the next frame's logo
 * value is a transition from where it was, not a jump.
 */
function freeze(el: HTMLElement): Array<[SVGElement, string]> {
  const parts: Array<[SVGElement, string]> = [];
  for (const [sel, logo] of SETTLE) {
    const p = el.querySelector?.<SVGElement>(sel);
    if (!p) continue;
    const cs = getComputedStyle(p);
    for (const prop of ['d', 'stroke-dashoffset', 'opacity']) {
      const v = cs.getPropertyValue(prop);
      if (v) p.style.setProperty(prop, v);
    }
    parts.push([p, logo]);
  }
  el.classList.add('is-ready');
  return parts;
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
  const parts = freeze(el);
  // Only the screen's own fade ends it (the mark's settle is longer and also sends transitionend, which bubbles).
  el.addEventListener('transitionend', (e) => {
    if (!e || e.target === el) el.remove();
  });
  setTimeout(() => el.remove(), REMOVE_AFTER_MS);
  // The next frame, so the class change is a transition from opacity 1 and the mark eases from where it stopped.
  requestAnimationFrame(() => {
    for (const [p, logo] of parts) {
      p.style.setProperty('d', `path("${logo}")`);
      p.style.setProperty('stroke-dashoffset', '0');
      p.style.setProperty('opacity', '1');
    }
    el.classList.add('is-leaving');
  });
}
