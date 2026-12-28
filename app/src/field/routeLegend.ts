// The route legend: one row per kind of thing on the field.
import { cornerAnchor, LEGEND_SIDE_INSET, fieldRect, type View } from './fieldView';
import { Placer, type BoxRect } from './placer';
import { ROUTE_KIND_LABEL } from './routePlan';
import { hatch, uiFont, withAlpha, type Palette } from '../lib/canvas';
import type { RouteColors } from './routeColors';
import { badge, arrowHead, clockGlyph, type Ctx, diamondPath, flagGlyph, pinPath, starPath, tagGlyph } from './routeShapes';

/** 'nogo': the project's no-go areas (route sheets list it when they draw one). */
export type LegendKind = 'drive' | 'start' | 'intake' | 'score' | 'wait' | 'park' | 'end' | 'marker' | 'error' | 'nominal' | 'fix' | 'odo' | 'nogo';

const LEGEND_ORDER: LegendKind[] = ['drive', 'start', 'intake', 'score', 'wait', 'park', 'end', 'marker', 'nominal', 'error', 'fix', 'odo', 'nogo'];
const LEGEND_TEXT: Record<LegendKind, string> = {
  ...ROUTE_KIND_LABEL,
  nominal: 'Approximate',
  error: 'Flagged',
  fix: 'Tag fix',
  odo: 'Odometry',
  nogo: 'No-go area',
};

function legendGlyph(ctx: Ctx, k: LegendKind, x: number, y: number, ink: string, C: RouteColors, P: Palette) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (k) {
    case 'drive':
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x + 4, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ink;
      arrowHead(ctx, x + 8, y, 0, 6);
      break;
    case 'start':
      badge(ctx, x, y, 8, 'S', ink, C, false);
      break;
    case 'intake':
      diamondPath(ctx, x, y, 6);
      ctx.fillStyle = C.intake;
      ctx.fill();
      break;
    case 'score':
      starPath(ctx, x, y, 7);
      ctx.fillStyle = C.score;
      ctx.fill();
      break;
    case 'wait':
      clockGlyph(ctx, x, y, 12, C.wait, C.panel);
      break;
    case 'park':
      flagGlyph(ctx, x - 4, y + 6, 12, ink, C.panel, false, C.panel);
      break;
    case 'end':
      flagGlyph(ctx, x - 4, y + 6, 12, ink, C.panel, true, C.panel);
      break;
    case 'marker':
      pinPath(ctx, x, y + 5, 10);
      ctx.fillStyle = ink;
      ctx.fill();
      break;
    case 'nominal':
      diamondPath(ctx, x, y, 6);
      ctx.strokeStyle = C.text;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      break;
    case 'error':
      badge(ctx, x, y, 8, '!', C.error, C, false, C.error);
      break;
    case 'fix':
      ctx.fillStyle = withAlpha(C.fix, 0.24);
      ctx.fillRect(x - 8, y - 5, 13, 10);
      ctx.strokeStyle = C.fix;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 8, y - 5, 13, 10);
      tagGlyph(ctx, x + 6, y - 5, 6, C.fix, C.panel, C.panel);
      break;
    case 'odo':
      ctx.strokeStyle = C.odo;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x - 5, y - 4, 10, 8);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'nogo':
      // as field/keepOutDraw.ts draws an area that applies: a light fill, the hatch, and a solid outline in --stop
      ctx.beginPath();
      ctx.rect(x - 8, y - 6, 16, 12);
      ctx.fillStyle = withAlpha(P.stop, 0.1);
      ctx.fill();
      ctx.fillStyle = hatch(ctx, P.stop, 0.55);
      ctx.fill();
      ctx.strokeStyle = P.stop;
      ctx.lineWidth = 2;
      ctx.stroke();
      break;
  }
  ctx.restore();
}

function overlaps(a: BoxRect, b: BoxRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** The box moved toward the middle of a w x h canvas, the shorter way, until it is 4 px off each of `letters`. */
export function clearOf(r: BoxRect, letters: readonly BoxRect[], w: number, h: number): BoxRect {
  const out = { ...r };
  // twice: off one letter, it can come to lie on the other
  for (const a of [...letters, ...letters]) {
    if (!overlaps(out, { x: a.x - 4, y: a.y - 4, w: a.w + 8, h: a.h + 8 })) continue;
    const dx = r.x + r.w / 2 < w / 2 ? a.x + a.w + 4 - out.x : a.x - 4 - out.w - out.x;
    const dy = r.y + r.h / 2 < h / 2 ? a.y + a.h + 4 - out.y : a.y - 4 - out.h - out.y;
    if (Math.abs(dx) <= Math.abs(dy)) out.x += dx;
    else out.y += dy;
  }
  return out;
}

/**
 * The legend box: one row per kind on the field (and the pose sources), in one or two columns.  Tries the given
 * corners in order and draws at the first where it fits inside the canvas without covering `avoid` boxes.  Draws
 * nothing (and returns null) when it cannot fit, so it never clips.
 */
export function drawLegend(
  ctx: Ctx,
  kinds: Set<LegendKind>,
  ink: string,
  C: RouteColors,
  P: Palette,
  w: number,
  h: number,
  avoid: (BoxRect | null)[],
  /** placer: the frame's label layout (the legend picks its least crowded corner and is registered there); view: the
   *  field, so the legend stays off the tile label bands, and beside the field where there is room; memory: the corner
   *  of the last frame, kept until another is clearly freer. */
  opts: { placer?: Placer; view?: View; memory?: { corner: number } } = {},
): BoxRect | null {
  const items = LEGEND_ORDER.filter((k) => kinds.has(k));
  if (!items.length) return null;
  ctx.save();
  ctx.font = uiFont(11, 600);
  const rowH = 18;
  const pad = 7;
  const glyphW = 22;
  const textW = Math.max(...items.map((k) => ctx.measureText(LEGEND_TEXT[k]).width));
  const colW = glyphW + textW + 8;
  let cols = 1;
  if (items.length * rowH + pad * 2 > h * 0.5) cols = 2;
  const rows = Math.ceil(items.length / cols);
  const bw = cols * colW + pad * 2 - 8;
  const bh = rows * rowH + pad * 2 - 2;
  // A legend that would hide a fifth of the canvas covers the route and robots it explains: leave it out (the
  // Legend tool and a larger card bring it back).
  if (bw * bh > w * h * 0.2) {
    ctx.restore();
    return null;
  }
  // The corners of the canvas (or, with a view, of the field where the tile labels have a band outside it, so the
  // legend never covers them).  With a placer: the least crowded corner (shapes, robots, boxes under it), the order
  // breaking ties; without: the first that fits.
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
  let box: BoxRect | null = null;
  let bestCost = Infinity;
  let bestCorner = -1;
  corners.forEach(([cornerX, cornerY], i) => {
    const r = clearOf({ x: cornerX, y: cornerY, w: bw, h: bh }, opts.placer?.axisLetters ?? [], w, h);
    const { x, y } = r;
    if (x < 4 || x + bw > w - 4 || y < 4 || y + bh > h - 4) return;
    if (avoid.some((a) => a && overlaps(r, a))) return;
    // off the field whenever it fits there: on it the legend hides zones and pieces
    const onField = v ? overlaps(r, fieldRect(v)) : false;
    const cost = (opts.placer ? opts.placer.areaCost(r) : 0) + i * 0.5 + (onField ? 20 : 0) - (opts.memory?.corner === i ? 2 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      box = r;
      bestCorner = i;
    }
  });
  if (opts.memory) opts.memory.corner = bestCorner;
  if (!box) {
    ctx.restore();
    return null;
  }
  const at: BoxRect = box;
  ctx.fillStyle = withAlpha(P.panel, 0.94);
  ctx.strokeStyle = P.borderStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(at.x, at.y, at.w, at.h, P.radius);
  ctx.fill();
  ctx.stroke();
  items.forEach((k, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    const gx = at.x + pad + col * colW + 10;
    const gy = at.y + pad + row * rowH + rowH / 2 - 1;
    legendGlyph(ctx, k, gx, gy, ink, C, P);
    ctx.font = uiFont(11, 600);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = P.text;
    ctx.fillText(LEGEND_TEXT[k], at.x + pad + col * colW + glyphW, gy + 0.5);
  });
  ctx.restore();
  opts.placer?.box(at, 4);
  return at;
}
