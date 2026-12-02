// Text measuring for the on-screen diagram (CONTROLLERS-SPEC section 4.5): an offscreen canvas measureText in the
// bundled UI font, the same family the SVG text uses (controllers.css), after the fonts are ready.  The PNG sheet
// measures with its own context in the same fonts (renderSheet.ts), so the screen and the PNG wrap alike.
import { useEffect, useState } from 'react';
import type { Measure } from '../diagramScene.ts';
import { sheetFont } from '../sheetLayout.ts';
import { sheetFontsReady } from '../renderSheet';

let ctx: CanvasRenderingContext2D | null = null;

/** Width of text in diagram units (the SVG draws text at its size in user units, so units = px at scale 1). */
export const measureUi: Measure = (text, size, weight) => {
  if (typeof document === 'undefined') return text.length * size * 0.6;
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * size * 0.6;
  ctx.font = sheetFont(size, weight, 'ui');
  return ctx.measureText(text).width;
};

/** Becomes true once the bundled fonts are ready (the diagram re-measures then); a counter so the scene memo can key on it. */
export function useFontsReady(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    void sheetFontsReady().then(() => {
      if (alive) setN((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, []);
  return n;
}
