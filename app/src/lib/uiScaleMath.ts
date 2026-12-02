// The UI scale steps and the keyboard zoom math (Ctrl+= / Ctrl+- / Ctrl+0), pure so `node --test` can load it.
// lib/uiScale.ts applies the scale (it touches localStorage and the document) and re-exports these.

/** The UI scales Kinetic offers (90 / 100 / 110 / 125 / 150 %).  150 % is for 4K screens at 100 % display scaling. */
export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5] as const;

/** The UI scale nearest to `z` (1 when `z` is not a finite number). */
export function nearestUiScale(z: number): number {
  if (typeof z !== 'number' || !Number.isFinite(z)) return 1;
  let best: number = UI_SCALES[0];
  for (const s of UI_SCALES) if (Math.abs(s - z) < Math.abs(best - z)) best = s;
  return best;
}

/**
 * The next UI scale from `current`: dir 1 = the next larger entry of UI_SCALES (Ctrl+=), -1 = the next smaller one
 * (Ctrl+-), 0 = the nearest entry.  Clamps at both ends.  A value that is not in the list steps to the first entry
 * beyond it in that direction (1.2 steps up to 1.25 and down to 1.1); a value that is not a finite number counts as 1.
 */
export function stepUiScale(current: number, dir: -1 | 0 | 1): number {
  const z = typeof current === 'number' && Number.isFinite(current) ? current : 1;
  if (dir === 0) return nearestUiScale(z);
  const eps = 1e-6;
  if (dir > 0) {
    for (const s of UI_SCALES) if (s > z + eps) return s;
    return UI_SCALES[UI_SCALES.length - 1];
  }
  for (let i = UI_SCALES.length - 1; i >= 0; i--) if (UI_SCALES[i] < z - eps) return UI_SCALES[i];
  return UI_SCALES[0];
}
