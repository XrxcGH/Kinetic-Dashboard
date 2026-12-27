// The no-go areas on the field editor: their shapes and names, and the handles of the selected one.
import type { KKeepOut } from '@shared/protocol';
import { readableInk } from '../../field/fieldInk';
import { chipBox, drawChipText, fitText, LABEL_MIN_PX } from '../../field/fieldText';
import { fieldRect } from '../../field/fieldView';
import { anchorCands, putCand } from '../../field/labelCands';
import type { BoxRect, Placer } from '../../field/placer';
import { uiFont, withAlpha } from '../../lib/canvas';
import { shapePolygon } from '../math/collision';
import { keepOutHandles, type KeepOutHandle } from '../math/editor';
import { alertBadge, drawKnob, hatch, hoverHalo, inkMargin, pathOf, ring, type EditorColors } from './draw';
import type { Model } from './editorModel';
import { HIT_PX, PRIORITY, sameItem, type HitItem, type HitScene } from './hitTest';

/**
 * Spots for a no-go area's name: on its anchor first (anchorCands), then anywhere inside a big enough area, nearest the
 * anchor first, so a name can leave a spot that a route or a path runs over.
 */
function keepOutCands(placer: Placer, ax: number, ay: number, w: number, h: number, area: BoxRect): [number, number][] {
  const out = anchorCands(ax, ay, w, h, placer);
  if (area.w < w + 8 || area.h < h + 8) return out;
  const extra: [number, number, number][] = [];
  const nx = Math.max(1, Math.min(8, Math.floor(area.w / 24)));
  const ny = Math.max(1, Math.min(8, Math.floor(area.h / 18)));
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++) {
      const x = area.x + 4 + ((area.w - w - 8) * i) / nx;
      const y = area.y + 4 + ((area.h - h - 8) * j) / ny;
      extra.push([x, y, Math.hypot(x + w / 2 - ax, y + h / 2 - ay)]);
    }
  extra.sort((a, b) => a[2] - b[2]);
  let n = out.length;
  for (const [x, y] of extra) n = putCand(out, n, x, y);
  out.length = n;
  return out;
}

/** The spots slid in from the field's edges, so a name never hangs over the edge (a name wider than the field stays). */
function onField(cands: [number, number][], w: number, h: number, f: BoxRect): [number, number][] {
  if (w + 4 > f.w || h + 4 > f.h) return cands;
  for (const c of cands) {
    c[0] = Math.max(f.x + 2, Math.min(c[0], f.x + f.w - w - 2));
    c[1] = Math.max(f.y + 2, Math.min(c[1], f.y + f.h - h - 2));
  }
  return cands;
}

/**
 * True while no-go areas are being edited: one is selected, a no-go tool is on, or no file is open. Only then do their
 * insides take clicks; otherwise the outline and the name do, so a big area never swallows clicks on the field.
 */
function keepOutEditing(m: Model): boolean {
  const s = m.s;
  return s.selection.kind === 'keepOut' || s.tool.startsWith('keepOut') || !s.active;
}

/** The handles of the selected no-go area, in screen px. */
function keepOutHandlePoints(m: Model): { k: KKeepOut; hnd: KeepOutHandle; x: number; y: number }[] {
  const sel = m.s.selection.kind === 'keepOut' ? m.s.selection : null;
  if (!sel) return [];
  const k = m.project.keepOut.find((x) => x.id === sel.id);
  if (!k) return [];
  const knobIn = 22 / m.view.scale;
  return keepOutHandles(k.shape, knobIn).map((hnd) => {
    const [x, y] = m.pscr(hnd.x, hnd.y);
    return { k, hnd, x, y };
  });
}

export function drawKeepOuts(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene, colliding: Set<string>, placer: Placer, hover: HitItem | null) {
  const { project, s } = m;
  const editing = keepOutEditing(m);
  const sel = s.selection.kind === 'keepOut' ? s.selection : null;
  const labels: { k: KKeepOut; x: number; y: number; active: boolean; area: BoxRect }[] = [];
  for (const k of project.keepOut) {
    const active = k.enabled && (k.alliance === 'both' || k.alliance === m.alliance);
    const isSel = sel?.id === k.id;
    const hovered = hover?.kind === 'keepOut' && hover.id === k.id;
    let poly: [number, number][] = [];
    let circle: { x: number; y: number; r: number } | null = null;
    if (k.shape.type === 'circle') {
      const [cx, cy] = m.pscr(k.shape.cx, k.shape.cy);
      circle = { x: cx, y: cy, r: k.shape.r * m.view.scale };
    } else {
      poly = (shapePolygon(k.shape) ?? []).map((p) => m.pscr(p.x, p.y));
    }
    const color = active ? C.keepOut : C.muted;
    const outline = () => {
      ctx.beginPath();
      if (circle) ctx.arc(circle.x, circle.y, Math.max(1, circle.r), 0, Math.PI * 2);
      else pathOf(ctx, poly, true);
    };
    ctx.save();
    // margin band (the clearance the robot must keep)
    if (k.marginIn > 0 && active) {
      outline();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2 * k.marginIn * m.view.scale;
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
    ctx.lineWidth = isSel ? 3 : 2;
    ctx.strokeStyle = color;
    if (!active) ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (hovered && !isSel) {
      ctx.lineWidth = 6;
      ctx.strokeStyle = withAlpha(C.accent, 0.35);
      outline();
      ctx.stroke();
    }
    ctx.restore();
    // the field chips keep off the outline (a circle is an area they should rather not cover)
    if (circle) placer.soft(circle.x, circle.y, circle.r, 2);
    else placer.path(poly.flat(), true, 0.6);
    // label position: the centroid of the screen shape
    let lx: number;
    let ly: number;
    if (circle) {
      lx = circle.x;
      ly = circle.y;
    } else {
      lx = poly.reduce((a, p) => a + p[0], 0) / Math.max(1, poly.length);
      ly = poly.reduce((a, p) => a + p[1], 0) / Math.max(1, poly.length);
    }
    // small shapes: the name goes above them; the selected one: above its center handle
    const ys = circle ? [circle.y - circle.r, circle.y + circle.r] : poly.map((p) => p[1]);
    const xs = circle ? [circle.x - circle.r, circle.x + circle.r] : poly.map((p) => p[0]);
    const bw = Math.max(...xs) - Math.min(...xs);
    const bh = Math.max(...ys) - Math.min(...ys);
    ctx.save();
    ctx.font = uiFont(11, 700);
    const nameW = ctx.measureText(k.name).width;
    ctx.restore();
    if (bh < 44 || bw < nameW + 12) ly = Math.min(...ys) - 11;
    else if (isSel) ly -= 18;
    labels.push({ k, x: lx, y: ly, active, area: { x: Math.min(...xs), y: Math.min(...ys), w: bw, h: bh } });
    const flatPoly = poly.flat();
    scene.bodies.push(
      editing
        ? { item: { kind: 'keepOut', id: k.id }, priority: PRIORITY.keepOutBody, poly: circle ? undefined : flatPoly, circle: circle ?? undefined }
        : { item: { kind: 'keepOut', id: k.id }, priority: PRIORITY.keepOutOutline, poly: circle ? undefined : flatPoly, circle: circle ?? undefined, outline: HIT_PX.outline },
    );
  }
  // Names on chips, placed with the field's own labels. Scope words say what the color says. Areas often share a
  // center line (a structure inside a field half), so the selected area and the ones that apply are placed first. A
  // name with no clear spot is left out, and the outline still takes clicks; the selected area's name always shows.
  const font = uiFont(LABEL_MIN_PX, 700);
  const panel = C.P.panel;
  for (const L of labels) {
    const { k } = L;
    const tags: string[] = [];
    if (k.enabled && k.alliance !== 'both') tags.push(`${k.alliance} only`);
    if (k.autoOnly) tags.push('AUTO only');
    if (!k.enabled) tags.push('turned off');
    const text = fitText(ctx, tags.length ? `${k.name} · ${tags.join(', ')}` : k.name, 200, font);
    const chip = chipBox(ctx, font, text, 4, 1);
    const badge = colliding.has(k.id) ? 20 : 0; // the "!" badge right of the chip
    // in the text color, not the stop color, which reads as the Red alliance
    const tone = L.active ? C.P.text : C.muted;
    placer.label({
      prio: k.id === sel?.id ? 38 : L.active ? 34 : 32,
      w: chip.w + badge,
      h: chip.h,
      text: inkMargin(chip.text),
      em: LABEL_MIN_PX,
      group: 'ab:keepOut',
      cands: onField(keepOutCands(placer, L.x + badge / 2, L.y, chip.w + badge, chip.h, L.area), chip.w + badge, chip.h, fieldRect(m.view)),
      // Far spots in the area are fine, but never one that a path or robot drawn later runs over (such a line costs 16).
      lineCost: 2,
      softCost: 4,
      maxCost: 12,
      keep: k.id === sel?.id,
      draw: (box) => {
        const chipRect = { x: box.x, y: box.y, w: chip.w, h: chip.h };
        drawChipText(ctx, text, chipRect, { font, color: readableInk(tone, panel, C.P.text), bg: panel, border: withAlpha(tone, 0.6), padX: 4, padY: 1, radius: 4, src: 'ab:keepOut' });
        if (badge) alertBadge(ctx, box.x + chip.w + 10, box.y + chip.h / 2, C);
      },
      placed: (box) => {
        const body = scene.bodies.find((b) => b.item.kind === 'keepOut' && b.item.id === k.id);
        if (body && box) body.box = { x: box.x, y: box.y, w: chip.w, h: chip.h };
      },
    });
  }
  // the names keep off the handles, which drawKeepOutHandles draws over them
  for (const p of keepOutHandlePoints(m)) placer.block(p.x, p.y, p.hnd.kind === 'rotate' ? 10 : 7);
}

/** The handles of the selected no-go area: drawn over the field chips, so they can always be grabbed. */
export function drawKeepOutHandles(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene, hover: HitItem | null) {
  const sel = m.s.selection.kind === 'keepOut' ? m.s.selection : null;
  if (!sel) return;
  for (const { k, hnd, x, y } of keepOutHandlePoints(m)) {
    const item: HitItem = { kind: 'keepOutHandle', id: k.id, handle: hnd };
    const hovered = sameItem(hover, item);
    ctx.save();
    if (hovered) hoverHalo(ctx, x, y, 11, C);
    if (hnd.kind === 'rotate') {
      const c = k.shape.type === 'rect' ? m.pscr(k.shape.cx, k.shape.cy) : [x, y];
      drawKnob(ctx, c[0], c[1], x, y, C.keepOut, { selected: false, hovered: false }, C);
    } else {
      const isV = hnd.kind === 'vertex' && sel.vertex === hnd.index;
      ctx.fillStyle = isV ? C.keepOut : C.P.panel;
      ctx.strokeStyle = C.keepOut;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (hnd.kind === 'center') ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      else ctx.rect(x - 4.5, y - 4.5, 9, 9);
      ctx.fill();
      ctx.stroke();
      if (isV) ring(ctx, x, y, 9, C.ink, 1.5);
    }
    ctx.restore();
    scene.points.push({ item, x, y, r: HIT_PX.vertex, priority: PRIORITY.keepOutHandle });
  }
}
