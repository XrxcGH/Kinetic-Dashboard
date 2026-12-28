// Draws the field itself: the mat, the tiles, the axes of the readout frame, and the tile letters and numbers. Colors are
// inputs (a Palette), so the same code draws the screen and an export.
import { auditFrame } from '../lib/canvasAudit';
import { uiFont, type Palette } from '../lib/canvas';
import { canvasCss, chipBox, drawChipText, LABEL_MIN_PX } from './fieldText';
import { fieldRect, fromFrame, sideOf, toScreen, type Frame, type Side, type View } from './fieldView';
import { putCand } from './labelCands';
import { Placer, type BoxRect } from './placer';

const OUT: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

/**
 * The tile field on the purple surfaces of the theme: rounded corners, two tile tones, hairline tile seams, the
 * origin and axes of the readout frame, and the tile letters and numbers (outside the field when the view has label
 * bands). With a placer, the structure is registered and the labels are asked for there (drawn at its flush when it
 * is deferred); without one they are laid out among themselves and drawn at once.
 */
export function drawField(ctx: CanvasRenderingContext2D, v: View, tiles: number, P: Palette, frame: Frame = 'pedro', placer?: Placer) {
  const S = v.S;
  const f = fieldRect(v);
  const { x: left, y: top, w: size } = f;
  // Gently rounded like the cards; square when the corner radius setting is 0.
  const radius = P.radius <= 0 ? 0 : Math.max(3, Math.min(10, size * 0.025, P.radius + 2));
  auditFrame(ctx); // dev-only label registry for npm run audit:ui (no-op unless the audit runs)
  const [cw, ch] = canvasCss(ctx);
  const pl = placer ?? new Placer(cw, ch);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, size, size, radius);
  ctx.clip();
  ctx.fillStyle = P.fieldBg;
  ctx.fillRect(left, top, size, size);
  const t = S / tiles;
  ctx.fillStyle = P.fieldTile;
  for (let i = 0; i < tiles; i++)
    for (let j = 0; j < tiles; j++) {
      if ((i + j) % 2) continue;
      poly(ctx, v, [i * t, j * t, (i + 1) * t, j * t, (i + 1) * t, (j + 1) * t, i * t, (j + 1) * t]);
      ctx.fill();
    }
  ctx.strokeStyle = P.fieldLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < tiles; i++) {
    line(ctx, v, i * t, 0, i * t, S);
    line(ctx, v, 0, i * t, S, i * t);
    pl.line(...toScreen(v, i * t, 0), ...toScreen(v, i * t, S), 0.4);
    pl.line(...toScreen(v, 0, i * t), ...toScreen(v, S, i * t), 0.4);
  }
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 2;
  ctx.strokeStyle = P.borderStrong;
  ctx.beginPath();
  ctx.roundRect(left, top, size, size, radius);
  ctx.stroke();
  pl.path([left, top, left + size, top, left + size, top + size, left, top + size], true, 1);

  // Tile letters and numbers first: in their bands they are placed right away (nothing else may go there), inside the
  // field they are the lowest priority label and go last.
  drawTileLabels(ctx, v, tiles, P, pl);

  // origin + axes of the readout frame, so the orientation is always clear (Pedro: in the corner; FTC: at the center)
  const band = v.tileBand;
  const len = Math.min(18, S / 6);
  const at = (fx: number, fy: number) => toScreen(v, ...fromFrame(frame, S, fx, fy));
  const [ox, oy] = at(0, 0);
  const [ax, ay] = at(len, 0);
  const [bx, by] = at(0, len);
  // over the zones of the field drawing, on a line in the field color so they show on a red or blue zone too
  pl.drawLater(() => {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    arrow(ctx, ox, oy, ax, ay, P.fieldBg);
    arrow(ctx, ox, oy, bx, by, P.fieldBg);
    ctx.lineWidth = 2;
    arrow(ctx, ox, oy, ax, ay, P.stop);
    arrow(ctx, ox, oy, bx, by, P.go);
    ctx.restore();
  });
  pl.line(ox, oy, ax, ay, 1);
  pl.line(ox, oy, bx, by, 1);
  pl.block(ax, ay, 4);
  pl.block(bx, by, 4);
  const axisFont = uiFont(LABEL_MIN_PX, 700);
  const axisLabel = (text: string, tx: number, ty: number, color: string) => {
    const b = chipBox(ctx, axisFont, text, 3, 1);
    // beside the arrow tip, on the field side first (Pedro: the arrows run along the field border)
    const ux = tx - ox;
    const uy = ty - oy;
    const ul = Math.hypot(ux, uy) || 1;
    const dx = ux / ul;
    const dy = uy / ul;
    let nx = -dy;
    let ny = dx;
    if (nx * (v.cx - tx) + ny * (v.cy - ty) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const off = Math.max(b.w, b.h) / 2 + 4;
    const cands = pl.list();
    let n = 0;
    // each spot is the box centered on a point; with label bands the glyphs stay on the field (the bands are for the
    // tile letters and numbers)
    const c = (px: number, py: number) => {
      const x0 = px - b.w / 2;
      const y0 = py - b.h / 2;
      if (!band || (x0 >= f.x + 1 && y0 >= f.y + 1 && x0 + b.w <= f.x + f.w - 1 && y0 + b.h <= f.y + f.h - 1)) n = putCand(cands, n, x0, y0);
    };
    c(tx - dx * 3 + nx * off, ty - dy * 3 + ny * off);
    c(tx + dx * (off + 2), ty + dy * (off + 2));
    c(tx - dx * 3 - nx * off, ty - dy * 3 - ny * off);
    cands.length = n;
    if (n) pl.axisLetters.push({ x: cands[0][0], y: cands[0][1], w: b.w, h: b.h });
    pl.label({
      // before the field's own text and beside the arrow's tip, never farther off, where it would name nothing
      prio: 46,
      keep: true,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'axis',
      cands,
      lineCost: 1,
      draw: (box, crossed) =>
        drawChipText(ctx, text, box, { font: axisFont, color, bg: crossed ? P.panel : null, halo: P.fieldBg, padX: 3, padY: 1, src: 'field:axis' }),
    });
  };
  axisLabel('x', ax, ay, P.stop);
  axisLabel('y', bx, by, P.go);
}

/** The tile letters and numbers (see drawField). */
function drawTileLabels(ctx: CanvasRenderingContext2D, v: View, tiles: number, P: Palette, pl: Placer) {
  const S = v.S;
  const f = fieldRect(v);
  const t = S / tiles;
  const band = v.tileBand;
  const tilePx = t * v.scale;
  if (band ? tilePx >= 24 : tilePx > 34) {
    const font = uiFont(LABEL_MIN_PX, 600);
    const tileLabel = (text: string, fx: number, fy: number, side: Side, group: string) => {
      const b = chipBox(ctx, font, text, 3, 1);
      const [ex, ey] = toScreen(v, fx, fy); // the point on the field edge
      const [ox2, oy2] = OUT[side];
      const cands = pl.list();
      if (band) {
        // centered in the band
        const d = band.size / 2;
        putCand(cands, 0, ex + ox2 * d - b.w / 2, ey + oy2 * d - b.h / 2);
      } else {
        const din = Math.max(b.w, b.h) / 2 + 5;
        putCand(cands, 0, ex - ox2 * din - b.w / 2, ey - oy2 * din - b.h / 2);
      }
      cands.length = 1;
      (band ? pl.now : pl.label).call(pl, {
        prio: 10,
        w: b.w,
        h: b.h,
        text: b.text,
        em: LABEL_MIN_PX,
        group,
        cands,
        lineCost: 1,
        maxCost: 2,
        draw: (box, crossed) => {
          const inside = box.x + box.w > f.x && box.x < f.x + f.w && box.y + box.h > f.y && box.y < f.y + f.h;
          // In the band: drawn at the flush, over anything a later layer runs across the band (a robot's odometry
          // ring, a footprint at the field edge), with a halo in the stage color so such a line never cuts a glyph.
          // When such a line or footprint does run under the label, it goes on a chip in the stage color instead, like
          // a crossed label on the field (the halo alone still leaves the line under the letter).
          const paint = () =>
            drawChipText(ctx, text, box, {
              font,
              color: P.muted,
              bg: inside ? (crossed ? P.panel : null) : band && pl.runsUnder(box) ? P.bg2 : null,
              halo: inside ? P.fieldBg : P.bg2,
              padX: 3,
              padY: 1,
              src: 'field:tile',
            });
          if (band) pl.drawLater(paint);
          else paint();
        },
      });
    };
    const letters = band?.letters ?? sideOf(v, S / 2, 0);
    const numbers = band?.numbers ?? sideOf(v, 0, S / 2);
    for (let i = 0; i < tiles; i++) {
      tileLabel(String.fromCharCode(65 + i), (i + 0.5) * t, 0, letters, 'tile:x');
      tileLabel(String(i + 1), 0, (i + 0.5) * t, numbers, 'tile:y');
    }
  }
  // The bands belong to the tile labels: every other label stays out of them (on the field, next to what it names).
  if (band) {
    for (const side of [band.letters, band.numbers]) {
      const sz = band.size;
      const r: BoxRect =
        side === 'top' ? { x: f.x, y: f.y - sz, w: f.w, h: sz - 2 }
        : side === 'bottom' ? { x: f.x, y: f.y + f.h + 2, w: f.w, h: sz - 2 }
        : side === 'left' ? { x: f.x - sz, y: f.y, w: sz - 2, h: f.h }
        : { x: f.x + f.w + 2, y: f.y, w: sz - 2, h: f.h };
      pl.box(r, 0);
    }
  }
}

function line(ctx: CanvasRenderingContext2D, v: View, ax: number, ay: number, bx: number, by: number) {
  const [x0, y0] = toScreen(v, ax, ay);
  const [x1, y1] = toScreen(v, bx, by);
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
}

export function poly(ctx: CanvasRenderingContext2D, v: View, pts: number[], close = true) {
  ctx.beginPath();
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [sx, sy] = toScreen(v, pts[i], pts[i + 1]);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  if (close) ctx.closePath();
}

export function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, head = 7) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
  ctx.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}
