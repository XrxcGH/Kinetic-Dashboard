// The Field widget's extension outline (PRACTICE-MATCH-SPEC §4.14; item 10 plan S55): when the open project's expansion
// check (practice/legality.ts envelopeCheck, published through field/projectInfo.ts as FieldProject.envelope) says
// "risk", a dashed outline of how far the extensions reach past the bumpers, around the live robot pose, with a "!"
// badge and the check's words, so the state never rests on color alone.  Nothing is drawn when the check says inside,
// unknown, or none.
//
// Pure and node-loadable (node --test): envelopeOutlineOps turns a pose, the robot size, and the side reaches into draw
// ops in Pedro inches (the drawing frame), from a pose in either field frame (pedro or ftc).  drawEnvelopeOutline paints
// those ops on a canvas through the helpers the caller passes (the view's toScreen, the frame's label layout, and the
// chip drawing), so this file imports only the pure frame helpers at run time.
import type { BoxRect, Cands, Placer } from './fieldView';
import { footprintCornersAt, frameHeadingToPedro, framePointToPedro, type FieldFrame, type XY } from './routePlan.ts';

/** How far the extensions reach past the bumpers on each side (in; 0 = nothing). EnvelopeResult.sides. */
export interface EnvelopeSides {
  front: number;
  back: number;
  left: number;
  right: number;
}

/** The expansion check's state, as practice/legality.ts EnvelopeStatus. Only 'risk' draws. */
export type EnvelopeDrawStatus = 'inside' | 'risk' | 'unknown' | 'none';

export interface EnvelopeOutlineInput {
  /** The pose point in `frame` (in) and its heading (rad, counter-clockwise from the frame's +x). */
  x: number;
  y: number;
  headingRad: number;
  frame: FieldFrame;
  /** The field side (in), for the ftc frame's conversion. */
  fieldSizeIn: number;
  /** The robot box with bumpers (in): w side to side, l front to back. */
  robot: { w: number; l: number };
  /** Where the box center is from the pose point, [forward, left] (in): drawRobot's center. Absent: centered. */
  center?: XY;
  sides: EnvelopeSides;
  status: EnvelopeDrawStatus;
  /** The check's words ("Risk of R105: 26 in front to back (limit 24 in)"). */
  text: string;
  /** The same in a few words, for a small field or a narrow canvas ("Risk of R105"). */
  shortText: string;
}

/** The outline's dash (px): finer than an odometry-only robot's [6, 4], so the two never read alike. */
export const ENVELOPE_DASH: readonly number[] = [3, 3];

/** What the outline draws, in Pedro inches. */
export type EnvelopeDrawOp =
  /** The robot box grown by the side reaches: front-left, front-right, rear-right, rear-left. */
  | { op: 'outline'; points: XY[]; dash: readonly number[] }
  /** The "!" badge, at the outline's front-left corner. */
  | { op: 'badge'; at: XY; glyph: '!' }
  /** The check's words beside the badge (the short form where the long one does not fit). */
  | { op: 'text'; at: XY; text: string; shortText: string };

const fin = (v: number) => (Number.isFinite(v) ? v : 0);
const reach = (v: number) => Math.max(0, fin(v));

/**
 * The outline, the badge, and the words for one robot pose, in Pedro inches; [] unless the status is 'risk' (and for a
 * pose or robot size that is not a number). Side reaches are past the bumpers; a side at 0 keeps the bumper line.
 */
export function envelopeOutlineOps(input: EnvelopeOutlineInput): EnvelopeDrawOp[] {
  if (input.status !== 'risk') return [];
  const { robot, sides } = input;
  if (![input.x, input.y, input.headingRad, robot.w, robot.l].every(Number.isFinite) || robot.w <= 0 || robot.l <= 0) return [];
  const [px, py] = framePointToPedro(input.frame, input.fieldSizeIn, input.x, input.y);
  const h = frameHeadingToPedro(input.frame, input.headingRad);
  const front = reach(sides.front);
  const back = reach(sides.back);
  const left = reach(sides.left);
  const right = reach(sides.right);
  const c: XY = input.center ? [fin(input.center[0]), fin(input.center[1])] : [0, 0];
  // the robot box grown on each side; its center moves by half the difference of the opposite reaches
  const points = footprintCornersAt(px, py, h, {
    w: robot.w + left + right,
    l: robot.l + front + back,
    center: [c[0] + (front - back) / 2, c[1] + (left - right) / 2],
  });
  return [
    { op: 'outline', points, dash: ENVELOPE_DASH },
    { op: 'badge', at: points[0], glyph: '!' },
    { op: 'text', at: points[0], text: input.text, shortText: input.shortText || input.text },
  ];
}

/** What drawEnvelopeOutline needs from the caller's canvas code (fieldView's helpers, bound to the widget's view). */
export interface EnvelopeDrawKit {
  /** Pedro inches to canvas px (fieldView toScreen with the widget's view). */
  toScreen(x: number, y: number): readonly [number, number];
  /** The frame's label layout: the outline and the badge are registered, and the words are queued as a label. */
  placer: Pick<Placer, 'path' | 'block' | 'label'>;
  /** A chip's size for a text (fieldView chipBox with the widget's chip font). */
  measure(text: string): { w: number; h: number; text: BoxRect };
  /** Top-left corners for a w x h label around a circle (fieldView aroundCands with the placer). */
  around(cx: number, cy: number, r: number, w: number, h: number): Cands;
  /** Draws the words on their chip (fieldView drawChipText). */
  chip(text: string, box: BoxRect): void;
  /** Called after the badge's "!" is drawn, with its center (the UI audit's text registry). */
  onText?(text: string, x: number, y: number): void;
  /** The outline and the badge ring (--warn), the badge fill (--panel), and the "!" (--text: AA on --panel). */
  colors: { line: string; fill: string; glyph: string };
  /** The badge's font (bold, at least the smallest label size). */
  badgeFont: string;
  /** The badge radius (px). */
  badgeR: number;
  /** The widest label (px) the canvas has room for: a longer one gives way to the short words. */
  maxTextW: number;
  /** Use the short words (a small field). */
  short?: boolean;
}

/** The label priority of the words: under the robot's own label (100), over route badges (60) and markers (70). */
export const ENVELOPE_LABEL_PRIO = 92;

/**
 * Draws the extension outline of one robot pose (envelopeOutlineOps) and returns its ops: the dashed outline, the "!"
 * badge on its front-left corner, and the check's words on a chip beside the badge (placed with the frame's labels,
 * kept even on a crowded field). Draws nothing and returns [] unless the status is 'risk'.
 */
export function drawEnvelopeOutline(ctx: CanvasRenderingContext2D, input: EnvelopeOutlineInput, kit: EnvelopeDrawKit): EnvelopeDrawOp[] {
  const ops = envelopeOutlineOps(input);
  for (const o of ops) {
    if (o.op === 'outline') {
      const scr: number[] = [];
      for (const [x, y] of o.points) scr.push(...kit.toScreen(x, y));
      ctx.save();
      ctx.strokeStyle = kit.colors.line;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.setLineDash(o.dash as number[]);
      ctx.beginPath();
      for (let i = 0; i < scr.length; i += 2) {
        if (i === 0) ctx.moveTo(scr[i], scr[i + 1]);
        else ctx.lineTo(scr[i], scr[i + 1]);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      kit.placer.path(scr, true, 0.8);
    } else if (o.op === 'badge') {
      const [bx, by] = kit.toScreen(o.at[0], o.at[1]);
      const r = kit.badgeR;
      ctx.save();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fillStyle = kit.colors.fill;
      ctx.fill();
      ctx.strokeStyle = kit.colors.line;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = kit.badgeFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = kit.colors.glyph;
      ctx.fillText(o.glyph, bx, by + 0.5);
      ctx.restore();
      kit.onText?.(o.glyph, bx, by + 0.5);
      kit.placer.block(bx, by, r + 1);
    } else {
      const [bx, by] = kit.toScreen(o.at[0], o.at[1]);
      let text = kit.short ? o.shortText : o.text;
      let b = kit.measure(text);
      if (b.w > kit.maxTextW && text !== o.shortText) {
        text = o.shortText;
        b = kit.measure(text);
      }
      kit.placer.label({
        prio: ENVELOPE_LABEL_PRIO,
        w: b.w,
        h: b.h,
        text: b.text,
        group: 'envelope',
        cands: kit.around(bx, by, kit.badgeR, b.w, b.h),
        lineCost: 0.3,
        softCost: 0.3,
        keep: true,
        draw: (box) => kit.chip(text, box),
      });
    }
  }
  return ops;
}
