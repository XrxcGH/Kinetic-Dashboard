/**
 * Canvas clip regions for the canvas-label-on-line check, which tests only the part of a line the canvas really draws.
 * browser.mjs calls this before the app loads.  Wraps the 2D context (outside prelude.js's own wrappers, so
 * it must run after the prelude) and keeps, per canvas, the box (backing px) the current clip draws inside: the
 * bounding box of each clip() path (a rounded plot well counts as its rectangle), cut by the clip already in force,
 * kept across save() / restore(), and cleared by reset() or a width or height assignment (which clear the context).
 * Each 'seg' item a stroke() or strokeRect() adds to globalThis.__kineticCanvasText gets that box as `clip: [left, top,
 * right, bottom]`.  A clip(Path2D) has an unknown shape: lines drawn under it are left uncut.  Never breaks drawing.
 */
function __kineticAuditClips() {
  const G = globalThis;
  if (G.__kineticAuditClipsOn || typeof CanvasRenderingContext2D === 'undefined') return;
  G.__kineticAuditClipsOn = true;
  const P = CanvasRenderingContext2D.prototype;
  const wrap = (name, before, after) => {
    const orig = P[name];
    if (typeof orig !== 'function') return;
    P[name] = function (...args) {
      let memo;
      try {
        memo = before ? before(this, ...args) : undefined;
      } catch {
        /* never break drawing */
      }
      const out = orig.apply(this, args);
      try {
        if (after) after(this, memo, ...args);
      } catch {
        /* never break drawing */
      }
      return out;
    };
  };
  const T = (ctx, x, y) => {
    const m = ctx.getTransform();
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  };
  // the points of the current path (corners and control points: enough for its bounding box)
  const paths = new WeakMap();
  const pts = (ctx) => {
    let p = paths.get(ctx);
    if (!p) paths.set(ctx, (p = []));
    return p;
  };
  const add = (ctx, ...xy) => {
    const p = pts(ctx);
    for (let i = 0; i + 1 < xy.length; i += 2) p.push(T(ctx, xy[i], xy[i + 1]));
  };
  wrap('beginPath', (ctx) => paths.set(ctx, []));
  wrap('moveTo', (ctx, x, y) => add(ctx, x, y));
  wrap('lineTo', (ctx, x, y) => add(ctx, x, y));
  wrap('quadraticCurveTo', (ctx, a, b, x, y) => add(ctx, a, b, x, y));
  wrap('bezierCurveTo', (ctx, a, b, c, d, x, y) => add(ctx, a, b, c, d, x, y));
  wrap('arcTo', (ctx, a, b, c, d) => add(ctx, a, b, c, d));
  wrap('arc', (ctx, x, y, r) => add(ctx, x - r, y - r, x + r, y - r, x + r, y + r, x - r, y + r));
  wrap('ellipse', (ctx, x, y, rx, ry) => add(ctx, x - rx, y - ry, x + rx, y - ry, x + rx, y + ry, x - rx, y + ry));
  const rectish = (ctx, x, y, w, h) => add(ctx, x, y, x + w, y, x + w, y + h, x, y + h);
  wrap('rect', rectish);
  wrap('roundRect', rectish);

  const clips = new WeakMap(); // canvas -> { box: [l, t, r, b] | null, stack }
  const clipOf = (ctx) => {
    let s = clips.get(ctx.canvas);
    if (!s) clips.set(ctx.canvas, (s = { box: null, stack: [] }));
    return s;
  };
  wrap('save', (ctx) => {
    const s = clipOf(ctx);
    s.stack.push(s.box);
  });
  wrap('restore', (ctx) => {
    const s = clipOf(ctx);
    if (s.stack.length) s.box = s.stack.pop();
  });
  wrap('reset', (ctx) => clips.delete(ctx.canvas));
  wrap('clip', (ctx, arg) => {
    if (arg && typeof arg === 'object') return; // clip(Path2D): shape unknown
    const p = pts(ctx);
    if (!p.length) return;
    const xs = p.map((q) => q[0]);
    const ys = p.map((q) => q[1]);
    const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const s = clipOf(ctx);
    const o = s.box;
    s.box = o ? [Math.max(o[0], b[0]), Math.max(o[1], b[1]), Math.min(o[2], b[2]), Math.min(o[3], b[3])] : b;
  });
  if (typeof HTMLCanvasElement !== 'undefined') {
    for (const prop of ['width', 'height']) {
      const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
      if (!d || !d.set) continue;
      Object.defineProperty(HTMLCanvasElement.prototype, prop, {
        ...d,
        set(v) {
          clips.delete(this);
          d.set.call(this, v);
        },
      });
    }
  }
  // stroke / strokeRect: the 'seg' items the prelude adds inside the call get the clip box
  const itemsOf = (ctx) => {
    const id = ctx.canvas && ctx.canvas.dataset && ctx.canvas.dataset.auditId;
    const e = id && G.__kineticCanvasText && G.__kineticCanvasText[id];
    return e ? e.items : null;
  };
  const tag = (ctx, before) => {
    const box = clips.get(ctx.canvas)?.box;
    const items = itemsOf(ctx);
    if (!box || !items) return;
    // the prelude starts a fresh list when one grows past its cap: then every item in it is new
    const from = before && before.items === items ? before.n : 0;
    for (let i = from; i < items.length; i++) if (items[i].kind === 'seg') items[i].clip = box;
  };
  const count = (ctx) => {
    const items = itemsOf(ctx);
    return { items, n: items ? items.length : 0 };
  };
  wrap('stroke', count, tag);
  wrap('strokeRect', count, tag);
}
