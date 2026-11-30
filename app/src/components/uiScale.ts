// UI scale (90 / 100 / 110 / 125 %), applied with CSS zoom on the root element and remembered per computer.
import { create } from 'zustand';

export const UI_SCALES = [0.9, 1, 1.1, 1.25] as const;
const KEY = 'kinetic.uiScale';

function read(): number {
  try {
    const v = parseFloat(localStorage.getItem(KEY) || '1');
    return (UI_SCALES as readonly number[]).includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

function apply(scale: number) {
  (document.documentElement.style as CSSStyleDeclaration & { zoom: string }).zoom = scale === 1 ? '' : String(scale);
}

export const useUiScale = create<{ scale: number }>(() => ({ scale: read() }));
apply(useUiScale.getState().scale);

export function setUiScale(scale: number) {
  try {
    localStorage.setItem(KEY, String(scale));
  } catch {
    /* ignore */
  }
  apply(scale);
  useUiScale.setState({ scale });
}
