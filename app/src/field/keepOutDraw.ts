// No-go areas of the Auto Builder project on the Field widget (field/projectInfo.ts holds them, in Pedro inches).
// An area applies (keepOutApplies in projectInfo.ts) when its scope is both alliances or the shown one, and it is not
// AUTO-only or AUTO is on now: the same rule as activeKeepOuts in autobuilder/math/collision.ts.  An area that applies
// is filled, hatched, outlined solid, and drawn with its margin band (as the Auto Builder editor draws it); one that
// does not is muted, dashed, and not hatched.  Every area is named on a chip with its scope in words ("red only",
// "AUTO only"), so color is never the only cue.  Off areas (enabled false) are skipped.
import { auditPath } from '../lib/canvasAudit';
import { hatch, uiFont, withAlpha, type Palette } from '../lib/canvas';
import { readableInk } from './fieldInk';
import { chipBox, drawChipText, fitText, LABEL_MIN_PX } from './fieldText';
import { toScreen, type View } from './fieldView';
import { anchorCands, aroundInto } from './labelCands';
import type { Placer } from './placer';
import { keepOutApplies, keepOutLabel, type FieldKeepOut } from './projectInfo';

export interface KeepOutDrawOptions {
  P: Palette;
  placer?: Placer;
  /** The alliance the field shows. */
  alliance: 'red' | 'blue';
  /** AUTO is on (or no OpMode runs: the planning view); false during TeleOp. */
  autoNow: boolean;
  /** Name labels (the caller leaves them out on fields too small to read them). */
  labels: boolean;
}

/** Label priority in the placer: above field text (30), below the robot's own overlays (40). */
const LABEL_PRIO = 35;
/** Sides of the polygon a circle registers in the placer. */
const CIRCLE_SIDES = 24;
/** Widest name chip (px); longer names end in an ellipsis. */
const LABEL_MAX_W = 200;

/** Draws the enabled areas. */
export function drawKeepOutAreas(ctx: CanvasRenderingContext2D, v: View, areas: readonly FieldKeepOut[], o: KeepOutDrawOptions) {
  const { P, placer } = o;
  const font = uiFont(LABEL_MIN_PX, 600);
  for (const k of areas) {
    if (!k.enabled) continue;
    const active = keepOutApplies(k, o.alliance, o.autoNow);
    const color = active ? P.stop : P.muted;
    // the outline in screen px (a circle as a polygon for the placer and the audit)
    let scr: number[];
    let circle: { x: number; y: number; r: number } | null = null;
    if (k.circle) {
      const [cx, cy] = toScreen(v, k.circle.x, k.circle.y);
      circle = { x: cx, y: cy, r: Math.max(1, k.circle.r * v.scale) };
      scr = [];
      for (let i = 0; i < CIRCLE_SIDES; i++) {
        const a = (i / CIRCLE_SIDES) * Math.PI * 2;
        scr.push(cx + Math.cos(a) * circle.r, cy + Math.sin(a) * circle.r);
      }
    } else if (k.poly && k.poly.length >= 3) {
      scr = [];
      for (const [x, y] of k.poly) scr.push(...toScreen(v, x, y));
    } else continue;
    if (!scr.every(Number.isFinite)) continue;
    const outline = () => {
      ctx.beginPath();
      if (circle) ctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
      else {
        ctx.moveTo(scr[0], scr[1]);
        for (let i = 2; i + 1 < scr.length; i += 2) ctx.lineTo(scr[i], scr[i + 1]);
        ctx.closePath();
      }
    };
    ctx.save();
    // margin band: the clearance the robot must keep
    if (active && k.marginIn > 0) {
      outline();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2 * k.marginIn * v.scale;
      ctx.strokeStyle = withAlpha(color, 0.14);
      ctx.stroke();
    }
    outline();
    ctx.fillStyle = withAlpha(color, active ? 0.1 : 0.04);
    ctx.fill();
    if (active) {
      ctx.fillStyle = hatch(ctx, color, 0.55);
      ctx.fill();
    }
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    if (!active) ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.restore();
    auditPath(ctx, scr, true, 'field:nogo');
    placer?.path(scr, true, 0.6);

    if (!o.labels || !placer) continue;
    // the name chip at the screen centroid (moved off by the placer when something is in the way)
    let lx = 0;
    let ly = 0;
    const n = scr.length >> 1;
    if (circle) {
      lx = circle.x;
      ly = circle.y;
    } else {
      for (let i = 0; i < n; i++) {
        lx += scr[2 * i];
        ly += scr[2 * i + 1];
      }
      lx /= n;
      ly /= n;
    }
    ctx.save();
    const text = fitText(ctx, keepOutLabel(k), LABEL_MAX_W, font);
    ctx.restore();
    if (!text) continue;
    const b = chipBox(ctx, font, text, 4, 1);
    // the name of an area that applies in the text color: in the stop color it reads as the Red alliance
    const ink = active ? P.text : readableInk(color, P.panel, P.text);
    const border = active ? P.text : color;
    // on the area first; a small area (a structure at the wall) also gets the spots around it
    let rad = 0;
    for (let i = 0; i < n; i++) rad = Math.max(rad, Math.hypot(scr[2 * i] - lx, scr[2 * i + 1] - ly));
    const cands = anchorCands(lx, ly, b.w, b.h, placer);
    cands.length = aroundInto(cands, cands.length, lx, ly, rad, b.w, b.h, 3);
    placer.label({
      prio: LABEL_PRIO,
      w: b.w,
      h: b.h,
      text: b.text,
      em: LABEL_MIN_PX,
      group: 'field:nogo',
      cands,
      lineCost: 0.5,
      maxCost: 4,
      draw: (box) => drawChipText(ctx, text, box, { font, color: ink, bg: P.panel, border, padX: 4, padY: 1, radius: 4, src: 'field:nogo' }),
    });
  }
}
