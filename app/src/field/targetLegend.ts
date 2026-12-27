// The "Target" entry of the Field widget's legend, stacked on the route legend.
import { uiFont, withAlpha, type Palette } from '../lib/canvas';
import { cornerAnchor, LEGEND_SIDE_INSET, type View } from './fieldView';
import type { BoxRect, Placer } from './placer';

/** The words of the target pose's legend entry (next to its dashed glyph: the shape and the word, never color alone). */
export const TARGET_LEGEND_TEXT = 'Target';

/**
 * Where the one-row "Target" legend box goes (bw x bh on a w x h canvas). With the route legend's box `main`: right
 * under it (over it when `main` sits in the lower half, the other side when that does not fit), on the same side edge,
 * so the two read as one legend. Otherwise (or when neither fits): the corner spot of `corners` with the lowest
 * `cost` (the corner order breaking ties). A box must stay 4 px inside the canvas and off every `avoid` box (pass
 * `main` there too); null when nothing fits, so the entry is left out rather than clipped. Self-contained (no module
 * names inside), so tests/targetLegend.test.mjs can load it from this file's text.
 */
export function legendStackBox(
  main: BoxRect | null,
  bw: number,
  bh: number,
  w: number,
  h: number,
  avoid: readonly (BoxRect | null | undefined)[],
  corners: readonly (readonly [number, number])[],
  cost?: (r: BoxRect) => number,
): BoxRect | null {
  const fits = (r: BoxRect) =>
    r.x >= 4 &&
    r.y >= 4 &&
    r.x + r.w <= w - 4 &&
    r.y + r.h <= h - 4 &&
    !avoid.some((a) => !!a && r.x < a.x + a.w && r.x + r.w > a.x && r.y < a.y + a.h && r.y + r.h > a.y);
  if (main) {
    const x = main.x + main.w / 2 > w / 2 ? main.x + main.w - bw : main.x;
    const below = { x, y: main.y + main.h + 4, w: bw, h: bh };
    const above = { x, y: main.y - 4 - bh, w: bw, h: bh };
    const order = main.y + main.h / 2 < h / 2 ? [below, above] : [above, below];
    for (const r of order) if (fits(r)) return r;
  }
  let best: BoxRect | null = null;
  let bestCost = Infinity;
  corners.forEach(([x, y], i) => {
    const r = { x, y, w: bw, h: bh };
    if (!fits(r)) return;
    const k = (cost ? cost(r) : 0) + i * 0.5;
    if (k < bestCost) {
      bestCost = k;
      best = r;
    }
  });
  return best;
}

/**
 * The "Target" legend entry of the Field widget (target poses): a one-row box styled like the route
 * legend (field/routeLegend.ts drawLegend: 11 px text, 18 px row, 7 px padding) with a small dashed robot outline in `ink`
 * and the word. It is stacked on the route legend's box `main` (as wide as it) or, without one, put in the least
 * crowded field corner; registered in the placer; nothing is drawn (null) when it cannot fit.
 */
export function drawTargetLegend(
  ctx: CanvasRenderingContext2D,
  ink: string,
  P: Palette,
  w: number,
  h: number,
  main: BoxRect | null,
  avoid: readonly (BoxRect | null | undefined)[],
  opts: { placer?: Placer; view?: View } = {},
): BoxRect | null {
  const rowH = 18;
  const pad = 7;
  const glyphW = 22;
  ctx.save();
  ctx.font = uiFont(11, 600);
  const own = glyphW + ctx.measureText(TARGET_LEGEND_TEXT).width + pad * 2;
  const bw = Math.ceil(Math.max(own, main ? main.w : 0));
  const bh = rowH + pad * 2 - 2;
  const v = opts.view;
  const corners: [number, number][] = v
    ? (['tl', 'bl', 'tr', 'br'] as const).map((k): [number, number] => {
        const [ax, ay] = cornerAnchor(v, w, h, k, 8, LEGEND_SIDE_INSET);
        return [k[1] === 'l' ? ax : ax - bw, k[0] === 't' ? ay : ay - bh];
      })
    : [
        [8, 8],
        [8, h - 8 - bh],
      ];
  const pl = opts.placer;
  const at = legendStackBox(main, bw, bh, w, h, main ? [...avoid, main] : avoid, corners, pl ? (r) => pl.areaCost(r) : undefined);
  if (!at) {
    ctx.restore();
    return null;
  }
  ctx.fillStyle = withAlpha(P.panel, 0.94);
  ctx.strokeStyle = P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(at.x, at.y, at.w, at.h, P.radius);
  ctx.fill();
  ctx.stroke();
  // the glyph: a small robot outline, long-dashed, front edge heavier (right), a cross at its center
  const gx = at.x + pad + 10;
  const gy = at.y + pad + rowH / 2 - 1;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 2.5]);
  ctx.strokeRect(gx - 7, gy - 5, 14, 10);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(gx + 7, gy - 5);
  ctx.lineTo(gx + 7, gy + 5);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gx - 2.5, gy - 2.5);
  ctx.lineTo(gx + 2.5, gy + 2.5);
  ctx.moveTo(gx + 2.5, gy - 2.5);
  ctx.lineTo(gx - 2.5, gy + 2.5);
  ctx.stroke();
  ctx.font = uiFont(11, 600);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = P.text;
  ctx.fillText(TARGET_LEGEND_TEXT, at.x + pad + glyphW, gy + 0.5);
  ctx.restore();
  pl?.box(at, 4);
  return at;
}
