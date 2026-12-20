// The UI audit's in-page checks.  audit.mjs evaluates this file's source in the page, which defines
// window.__uiAudit = { run(opts), outline(findings), clearOutline() }.  run() returns { findings, stats }.
//
// Coordinates: getBoundingClientRect / Range rects are VISUAL px (they include the CSS zoom the browser build uses for
// the UI scale); computed styles, clientWidth, and scrollWidth are CSS px.  Z (the zoom on <html>) converts between
// them.  Every rect in a finding is visual px in the viewport, so it can be outlined on a screenshot.  Inside the
// Dashboard's scaled grid (Fit to window, data-fit-scale) the rects also carry that scale: the clip, spacing, alignment,
// icon, and canvas label spacing checks measure there in layout px with zAt(el) (Z times the scale); target-small and
// canvas-label-small stay in screen px, since what they judge is the size the user sees.
//
// Checks (ids used in the report; README.md describes each one):
//   clip-text, clip-text-allowed   text cut by an overflow:hidden/clip ancestor, or ellipsized
//   clip-element                   a control or box cut by an overflow:hidden ancestor
//   page-hscroll, viewport-overflow, card-overflow, hscroll
//   text-overlap                   two text runs drawn on top of each other
//   chip-overlap                   badges, chips, or buttons that run into each other
//   toast-covers                   a toast drawn over a card, a panel, a canvas, or a dialog (toasts belong in their lane)
//   toast-lane-tall                the open toast lane is taller than the page area it leaves
//   padding-asym, padding-small, padding-asym-v, gap-uneven, icon-misalign
//   align-inconsistent             one row of a card is centered while its siblings are left-aligned, or the reverse
//                                  (a painted button that fills its row counts as full width, not as centered)
//   font-small, target-small, contrast
//   canvas-label-overlap, canvas-label-crowded, canvas-label-hidden, canvas-label-on-mark, canvas-label-on-line,
//   canvas-label-outside, canvas-label-small
//   titlebar-drag                  a control in .titlebar that does not compute -webkit-app-region: no-drag
//   titlebar-drag-outside          an interactive element over .titlebar (not in it) not no-drag, itself or by a box around it
//   titlebar-clip, titlebar-overlap  .titlebar content cut or running out of the bar; the center over a cluster or
//                                  the caption-button reserve (the quick actions over the reserve too)
//   titlebar-height                .titlebar height is not --titlebar-h (within 0.5 px), or --titlebar-h is under 40
//   tabstrip-tool-clip, tabstrip-tool-contrast  the Dashboard tab-strip tools: cut, or text under 4.5:1 and icons,
//                                  borders, switch tracks and thumbs, pressed fills, and the focus ring under 3:1
//   alliance-color-only            an alliance mark (data-alliance, or an "alliance" class with a red or blue class)
//                                  with no word, and no glyph with the word in its accessible name (never color alone)
//
// __kineticAuditClips() (below) is also installed before the app loads (audit.mjs, right after prelude.js): it notes
// the canvas clip region on every stroked line the prelude records, and canvas-label-on-line tests only the part of
// a line inside it (the part the canvas really draws).

/**
 * Canvas clip regions for the canvas-label-on-line check.  Wraps the 2D context (outside prelude.js's own wrappers, so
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

(() => {
  const SEV = {
    'clip-text': 3,
    'text-overlap': 3,
    'toast-covers': 3,
    'toast-lane-tall': 2,
    'page-hscroll': 3,
    'viewport-overflow': 3,
    'canvas-label-overlap': 3,
    'canvas-label-outside': 3,
    'canvas-label-crowded': 2,
    'clip-element': 2,
    'card-overflow': 2,
    contrast: 2,
    'target-small': 2,
    'canvas-label-on-mark': 2,
    'canvas-label-on-line': 2,
    'icon-misalign': 2,
    'chip-overlap': 3,
    'align-inconsistent': 2,
    'canvas-label-hidden': 2,
    'padding-asym': 2,
    'padding-asym-v': 1,
    'padding-small': 1,
    'gap-uneven': 1,
    'font-small': 1,
    'canvas-label-small': 1,
    hscroll: 1,
    'clip-text-allowed': 1,
    'titlebar-drag': 3,
    'titlebar-drag-outside': 3,
    'titlebar-clip': 3,
    'titlebar-overlap': 3,
    'titlebar-height': 2,
    'tabstrip-tool-clip': 3,
    'tabstrip-tool-contrast': 2,
    'alliance-color-only': 3,
  };

  const OVERLAY_ID = '__kinetic_audit_overlay';
  /** Canvas labels whose glyphs are closer than this (CSS px) are reported as crowded. */
  const CROWD_PX = 3;
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'OPTGROUP', 'TITLE', 'HEAD', 'META', 'LINK']);
  const NON_BOX_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'svg', 'SVG', 'IMG', 'CANVAS', 'VIDEO', 'IFRAME', 'SPAN', 'KBD', 'CODE', 'TD', 'TH', 'TR', 'LI', 'UL', 'OL']);

  function run(opts = {}) {
    const t0 = performance.now();
    const Z = parseFloat(getComputedStyle(document.documentElement).zoom) || parseFloat(document.documentElement.style.zoom) || 1;
    const VW = window.innerWidth;
    const VH = window.innerHeight;
    const VIEW = { left: 0, top: 0, right: VW, bottom: VH };
    const findings = [];
    const stats = { elements: 0, textNodes: 0, boxes: 0, canvases: 0, canvasItems: 0 };

    // ------------------------------------------------------------------------------------------ helpers
    const csCache = new Map();
    const cs = (el) => {
      let s = csCache.get(el);
      if (!s) csCache.set(el, (s = getComputedStyle(el)));
      return s;
    };
    const rectCache = new Map();
    const R = (el) => {
      let r = rectCache.get(el);
      if (!r) rectCache.set(el, (r = el.getBoundingClientRect()));
      return r;
    };
    const px = (v) => parseFloat(v) || 0;
    /**
     * The Dashboard's Fit to window scale around `el`: the `data-fit-scale` of the scaled grid (Grid.tsx), as
     * lib/canvas.ts fitScaleOf reads it, or 1 outside it.  It is a transform, so it scales every rect but no computed
     * style; zAt(el) is the visual px per layout px there (Z times that scale).  The layout checks measure in layout px
     * with it, so a card is judged the same at every scale (its layout does not change, only the transform).
     */
    const fitK = (el) => {
      const v = Number(el?.closest?.('[data-fit-scale]')?.dataset.fitScale);
      return Number.isFinite(v) && v > 0 ? v : 1;
    };
    const zAt = (el) => Z * fitK(el);
    const inter = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
    const area = (r) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
    const empty = (r) => r.right - r.left <= 0.5 || r.bottom - r.top <= 0.5;
    const plain = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.right - r.left), h: Math.round(r.bottom - r.top) });
    const union = (rs) => {
      let u = null;
      for (const r of rs) {
        if (!r || r.right - r.left <= 0 || r.bottom - r.top <= 0) continue;
        u = u ? { left: Math.min(u.left, r.left), top: Math.min(u.top, r.top), right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
      return u;
    };
    const ignored = (el) => !!el.closest(`#${OVERLAY_ID}, [data-audit-ignore]`);
    const visible = (el) => {
      if (!el.isConnected) return false;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
      const r = R(el);
      return r.width > 0.5 && r.height > 0.5;
    };
    // A visually hidden ("sr-only") ancestor hides its whole subtree too: a <thead> clipped to 1x1 px still lays its <th>
    // cells out at full size, but none of them paints.  A tiny ancestor only counts when it clips (overflow or clip).
    const hidesSubtree = new Map();
    const srOnlyAncestor = (el) => {
      const p = el.parentElement;
      if (!p || p === document.body) return false;
      let v = hidesSubtree.get(p);
      if (v === undefined) {
        const s = cs(p);
        const r = R(p);
        v =
          s.clipPath === 'inset(50%)' ||
          (s.position === 'absolute' && !!s.clip && s.clip !== 'auto') ||
          ((r.width <= 2 || r.height <= 2) && s.overflow !== 'visible') ||
          srOnlyAncestor(p);
        hidesSubtree.set(p, v);
      }
      return v;
    };
    const srOnly = (el) => {
      const r = R(el);
      if (r.width <= 2 || r.height <= 2) return true;
      const s = cs(el);
      return s.clipPath === 'inset(50%)' || (s.position === 'absolute' && s.clip && s.clip !== 'auto') || srOnlyAncestor(el);
    };
    const clipsX = (s) => s.overflowX !== 'visible' || s.contain.includes('paint');
    const clipsY = (s) => s.overflowY !== 'visible' || s.contain.includes('paint');
    const scrolls = (v) => v === 'auto' || v === 'scroll';
    const paddingBox = (el) => {
      const r = R(el);
      const s = cs(el);
      const z = zAt(el);
      return { left: r.left + px(s.borderLeftWidth) * z, top: r.top + px(s.borderTopWidth) * z, right: r.right - px(s.borderRightWidth) * z, bottom: r.bottom - px(s.borderBottomWidth) * z };
    };
    const labelOf = (el) => {
      const t = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'))) || el.textContent || '';
      return t.replace(/\s+/g, ' ').trim().slice(0, 80);
    };

    /** A short, stable CSS path (classes, no state classes, no React ids). */
    const STATE_CLASS = /^(active|selected|open|opened|closed|hover|focus|focused|disabled|checked|is-|has-|wf-new|removing|fade|page-anim|anim|offline|online|live|dragging|drop-|editing|locked|dirty|busy|ok$|warn$|err$|error$)/;
    const selCache = new Map();
    const sel = (el) => {
      if (selCache.has(el)) return selCache.get(el);
      const parts = [];
      let e = el;
      for (let i = 0; e && e.nodeType === 1 && e !== document.body && i < 5; i++, e = e.parentElement) {
        let s = e.tagName.toLowerCase();
        if (e.id && !/[:\d]/.test(e.id[0]) && !e.id.includes(':')) {
          parts.unshift(`${s}#${e.id}`);
          break;
        }
        const cls = [...e.classList].filter((c) => !STATE_CLASS.test(c)).slice(0, 3);
        if (cls.length) s += '.' + cls.join('.');
        const role = e.getAttribute('role');
        if (!cls.length && role) s += `[role=${role}]`;
        parts.unshift(s);
      }
      const out = parts.join(' > ');
      selCache.set(el, out);
      return out;
    };
    /** Nearest heading-like text around the element, for humans reading the report. */
    const contextOf = (el) => {
      let e = el;
      for (let i = 0; e && e !== document.body && i < 12; i++, e = e.parentElement) {
        const lab = e.getAttribute && e.getAttribute('aria-label');
        if (lab && i > 0) return lab.slice(0, 60);
        const h = e.querySelector && e.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > header, :scope > [class*="title"], :scope > [class*="head"]');
        if (h && h !== el && i > 0) {
          const t = h.textContent.replace(/\s+/g, ' ').trim();
          if (t) return t.slice(0, 60);
        }
      }
      return '';
    };
    const add = (check, el, rect, text, detail, data = {}) => {
      findings.push({
        check,
        sev: SEV[check] ?? 1,
        sel: el ? sel(el) : '',
        ctx: el ? contextOf(el) : '',
        text: (text || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        rect: rect ? plain(rect) : null,
        detail,
        data,
        // the app frame (menu, connection bar, status bar): reported once, not on every page
        shell: !!el && el !== document.body && !el.closest('main') && !floatRoot(el),
      });
    };

    // Clip region of an element's box: viewport ∩ every clipping ancestor's padding box that applies to it.
    const clipCache = new Map();
    const clipFor = (el) => {
      if (clipCache.has(el)) return clipCache.get(el);
      let out = VIEW;
      const s = cs(el);
      if (s.position !== 'fixed') {
        let p = el.parentElement;
        if (s.position === 'absolute') while (p && p !== document.documentElement && cs(p).position === 'static' && cs(p).transform === 'none') p = p.parentElement;
        if (p && p !== document.documentElement && p !== document.body) {
          out = clipFor(p);
          const ps = cs(p);
          if (clipsX(ps) || clipsY(ps)) {
            const pb = paddingBox(p);
            out = inter(out, { left: clipsX(ps) ? pb.left : -1e9, right: clipsX(ps) ? pb.right : 1e9, top: clipsY(ps) ? pb.top : -1e9, bottom: clipsY(ps) ? pb.bottom : 1e9 });
          }
        }
      }
      clipCache.set(el, out);
      return out;
    };

    // Floating layers (dialogs, menus, popovers, anything fixed or absolutely placed above the page): text in one
    // layer may cover text in another on purpose.  floatRoot = the nearest such layer around an element.  Toasts are
    // not on this list: they have a lane of their own and must never cover the page (see toast-covers).
    const FLOAT_SEL = '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], .modal-backdrop, .menu, .popover, [data-audit-overlay]';
    const floatCache = new Map();
    const floatRoot = (el) => {
      if (!el || el === document.body || el === document.documentElement) return null;
      if (floatCache.has(el)) return floatCache.get(el);
      const s = cs(el);
      let out;
      if (el.matches(FLOAT_SEL) || s.position === 'fixed' || s.position === 'sticky' || (s.position === 'absolute' && (parseInt(s.zIndex, 10) || 0) >= 10)) out = el;
      else out = floatRoot(el.parentElement);
      floatCache.set(el, out);
      return out;
    };
    // Where an element's own text can show: its clip region, cut again by its own overflow.
    const textClip = (el) => {
      const s = cs(el);
      let c = clipFor(el);
      if (clipsX(s) || clipsY(s)) {
        const pb = paddingBox(el);
        c = inter(c, { left: clipsX(s) ? pb.left : -1e9, right: clipsX(s) ? pb.right : 1e9, top: clipsY(s) ? pb.top : -1e9, bottom: clipsY(s) ? pb.bottom : 1e9 });
      }
      return c;
    };

    // Whether the element is under something unrelated in a floating layer (an open dialog, a menu, a popover).
    const covered = (el, rect) => {
      const r = rect || R(el);
      const cx = (Math.max(r.left, 0) + Math.min(r.right, VW)) / 2;
      const cy = (Math.max(r.top, 0) + Math.min(r.bottom, VH)) / 2;
      if (cx < 0 || cy < 0 || cx > VW || cy > VH) return false;
      const stack = document.elementsFromPoint(cx, cy).filter((h) => !h.closest(`#${OVERLAY_ID}`));
      const top = stack[0];
      if (!top || top === el || el.contains(top) || top.contains(el)) return false;
      const layer = floatRoot(top);
      return !!layer && !layer.contains(el);
    };

    // Colors: any CSS color string -> [r, g, b, a] through a 1x1 canvas (handles color-mix, oklch, color()).
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = colorCanvas.height = 1;
    const cctx = colorCanvas.getContext('2d', { willReadFrequently: true });
    const colorCache = new Map();
    const rgba = (str) => {
      if (colorCache.has(str)) return colorCache.get(str);
      let out = null;
      if (str && str !== 'transparent' && !/^rgba\(0, 0, 0, 0\)$/.test(str)) {
        const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(str);
        if (m) {
          let a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
          out = [+m[1], +m[2], +m[3], a];
        } else {
          cctx.clearRect(0, 0, 1, 1);
          cctx.fillStyle = '#000';
          cctx.fillStyle = str;
          cctx.fillRect(0, 0, 1, 1);
          const d = cctx.getImageData(0, 0, 1, 1).data;
          out = [d[0], d[1], d[2], d[3] / 255];
        }
      } else out = [0, 0, 0, 0];
      colorCache.set(str, out);
      return out;
    };
    const over = (fg, bg) => {
      const a = fg[3];
      return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
    };
    const lum = (c) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (a, b) => {
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    const bgCache = new Map();
    /** Effective background behind an element: composited ancestor backgrounds; null when an image/gradient is in the way. */
    const bgOf = (el) => {
      if (bgCache.has(el)) return bgCache.get(el);
      const s = cs(el);
      let out;
      if (s.backgroundImage && s.backgroundImage !== 'none') out = null;
      else {
        const c = rgba(s.backgroundColor);
        const parent = el.parentElement;
        if (c[3] >= 0.99) out = c;
        else {
          const below = parent ? bgOf(parent) : [255, 255, 255, 1];
          out = below == null ? null : c[3] > 0 ? over(c, below) : below;
        }
      }
      bgCache.set(el, out);
      return out;
    };
    const opacityOf = (el) => {
      let o = 1;
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= px(cs(e).opacity) || (cs(e).opacity === '0' ? 0 : 1);
      return o;
    };

    /** Text that is not painted on purpose (color: transparent, as in the collapsed side menu's section titles). */
    const inkless = (el) => {
      const s = cs(el);
      return rgba(s.color)[3] === 0 || rgba(s.webkitTextFillColor || s.color)[3] === 0 || opacityOf(el) < 0.05;
    };

    // ------------------------------------------------------------------------------------------ collect
    const all = [];
    {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
        acceptNode: (n) => (SKIP_TAGS.has(n.tagName) || n.id === OVERLAY_ID || n.hasAttribute('data-audit-ignore') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (visible(n)) all.push(n);
    }
    const allSet = new Set(all);
    stats.elements = all.length;

    // Text runs: one per text node with visible characters, with its line boxes.
    const texts = [];
    {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walker.nextNode(); n && texts.length < 4000; n = walker.nextNode()) {
        const p = n.parentElement;
        if (!p || !allSet.has(p) || !/[\p{L}\p{N}]/u.test(n.data)) continue;
        if (SKIP_TAGS.has(p.tagName) || p.closest('select, textarea')) continue;
        range.selectNodeContents(n);
        const lines = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
        if (!lines.length) continue;
        texts.push({ node: n, el: p, lines, box: union(lines), text: n.data.replace(/\s+/g, ' ').trim() });
      }
    }
    stats.textNodes = texts.length;

    // ------------------------------------------------------------------------------------------ (a) clipped text
    {
      const seen = new Set();
      for (const t of texts) {
        if (srOnly(t.el) || inkless(t.el)) continue;
        // in visual px, as the rects are; the tolerances scale with the Fit to window scale (fitK), so they are the same
        // in layout px at every scale
        const fk = fitK(t.el);
        const fontPx = px(cs(t.el).fontSize) * Z * fk;
        const tolY = Math.max(2 * fk, fontPx * 0.18);
        let clipper = null;
        let how = '';
        let pbox = null;
        // walk up to the first ancestor (or the element itself) that cuts this text
        let a = t.el;
        const startPos = cs(t.el).position;
        for (let i = 0; a && a !== document.body && a !== document.documentElement && i < 40; i++, a = a.parentElement) {
          const s = cs(a);
          if (i > 0 && s.position === 'fixed') break;
          // a scroll box too short to show even its first lines is as bad as a cut
          if (scrolls(s.overflowY) && a.scrollHeight > a.clientHeight + 1 && a.clientHeight > 0 && a.clientHeight < 48 && t.box.bottom > paddingBox(a).bottom + tolY) {
            clipper = a;
            pbox = paddingBox(a);
            how = 'squeezed scroll box';
            break;
          }
          // scrolled content is not cut, whatever clips further up
          if (i > 0 && (scrolls(s.overflowY) || scrolls(s.overflowX))) break;
          const cx = clipsX(s) && !scrolls(s.overflowX);
          const cy = clipsY(s) && !scrolls(s.overflowY);
          if (!cx && !cy) continue;
          const pb = paddingBox(a);
          if (pb.right - pb.left <= 2 || pb.bottom - pb.top <= 2) break; // collapsed (an animation or an sr-only box)
          const outX = cx && (t.box.right > pb.right + fk || t.box.left < pb.left - fk);
          const outY = cy && (t.box.bottom > pb.bottom + tolY || t.box.top < pb.top - tolY);
          if (outX || outY) {
            clipper = a;
            pbox = pb;
            how = outX && outY ? 'both' : outX ? 'horizontal' : 'vertical';
            break;
          }
          if (startPos === 'absolute' && i === 0) continue;
        }
        let ellipsis = false;
        if (!clipper) {
          // text-overflow: ellipsis on the element or its parent (the text box may already be the cut one)
          for (const e of [t.el, t.el.parentElement]) {
            if (!e) continue;
            const s = cs(e);
            if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) {
              clipper = e;
              pbox = paddingBox(e);
              how = 'ellipsis';
              ellipsis = true;
              break;
            }
            const lc = s.webkitLineClamp || s.getPropertyValue('-webkit-line-clamp');
            if (lc && lc !== 'none' && e.scrollHeight > e.clientHeight + 1) {
              clipper = e;
              pbox = paddingBox(e);
              how = 'line-clamp';
              break;
            }
          }
        }
        if (!clipper) continue;
        if (empty(inter(t.box, textClip(t.el)))) continue; // scrolled away or off-screen: not this check
        const key = sel(clipper) + '|' + sel(t.el) + '|' + t.text.slice(0, 40);
        if (seen.has(key)) continue;
        seen.add(key);
        const needW = ellipsis ? clipper.scrollWidth * zAt(clipper) : t.box.right - t.box.left;
        const needH = t.box.bottom - t.box.top;
        const visW = pbox.right - pbox.left;
        const visH = pbox.bottom - pbox.top;
        const full = (t.el.closest('[title]')?.getAttribute('title') || '') + ' ' + (t.el.closest('[aria-label]')?.getAttribute('aria-label') || '');
        const allowEl = t.el.closest('[data-audit-allow-truncate]');
        const ct = (clipper.textContent || '').replace(/\s+/g, ' ').trim();
        const fullText = ct && ct.length <= 160 && (clipper === t.el || clipper === t.el.parentElement || ct.length <= t.text.length * 2) ? ct : t.text;
        if (allowEl) {
          const hasTip = full.replace(/\s+/g, ' ').includes(fullText.slice(0, 60)) || full.replace(/\s+/g, ' ').includes(t.text.slice(0, 60));
          if (hasTip) continue;
          add('clip-text-allowed', clipper, t.box, fullText, `Truncation is allowed here (data-audit-allow-truncate) but the full text is not in a title/aria-label tooltip.`, { how });
          continue;
        }
        add(
          'clip-text',
          clipper,
          inter(pbox, VIEW),
          fullText,
          `Text cut (${how}${how === 'horizontal' || how === 'both' ? `, ${t.box.right > pbox.right + fk ? `${Math.round((t.box.right - pbox.right) / zAt(clipper))} px past the right edge` : `${Math.round((pbox.left - t.box.left) / zAt(clipper))} px past the left edge`}` : ''}): needs ${Math.round(needW)}x${Math.round(needH)} px, visible box ${Math.round(visW)}x${Math.round(visH)} px` + (clipper !== t.el ? ` (cut by ${sel(clipper).split(' > ').pop()})` : ''),
          { how, need: [Math.round(needW), Math.round(needH)], visible: [Math.round(visW), Math.round(visH)], textEl: sel(t.el) },
        );
      }
    }

    // ------------------------------------------------------------------------------------------ (b) overflow
    {
      const se = document.scrollingElement || document.documentElement;
      if (se.scrollWidth > se.clientWidth + 1) add('page-hscroll', document.body, VIEW, '', `The window scrolls sideways: content is ${se.scrollWidth} px wide in ${se.clientWidth} px.`);
      // page-level scroll containers that scroll sideways
      for (const el of all) {
        const s = cs(el);
        if (!scrolls(s.overflowX) && s.overflowX !== 'visible') continue;
        const r = R(el);
        if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0) continue;
        if (!scrolls(s.overflowX)) continue;
        if (el.matches('[role=tablist], pre, code, table, [data-audit-allow-scroll], textarea, .cm-editor *, .cm-scroller') || el.closest('[data-audit-allow-scroll]')) continue;
        // A 2D canvas of placed items (the dashboard grid: every widget is absolutely positioned at its own x / y)
        // scrolls both ways by design when the window is narrower than the layout.  What overflows is a box whose
        // visible children are all absolutely positioned; it is reported as a low `hscroll`, not a page-level scroll.
        const edge = R(el).left + el.clientWidth * Z + 1;
        const placed = (c, depth) => {
          if (depth > 3) return false;
          for (const k of c.children) {
            if (!allSet.has(k)) continue;
            const kk = [...k.children].filter((x) => allSet.has(x));
            if (R(k).right > edge && kk.length >= 2 && kk.every((x) => cs(x).position === 'absolute')) return true;
            if (placed(k, depth + 1)) return true;
          }
          return false;
        };
        const canvas = placed(el, 1);
        const pageLevel = !canvas && (r.width >= VW * 0.55 || el.matches('main, .page, .page-wrap, .main'));
        add(pageLevel ? 'page-hscroll' : 'hscroll', el, inter(r, VIEW), labelOf(el).slice(0, 60), `${pageLevel ? 'Page area' : canvas ? 'Canvas of placed items' : 'Box'} scrolls sideways: content ${Math.round(el.scrollWidth)} px in ${Math.round(el.clientWidth)} px (CSS px).`, {
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          canvas,
        });
      }
    }

    const hasPaintEarly = (el) => {
      const s = cs(el);
      return rgba(s.backgroundColor)[3] > 0.04 || (px(s.borderTopWidth) + px(s.borderLeftWidth) > 0 && rgba(s.borderTopColor)[3] > 0.05);
    };

    // Card / panel boxes: something with a visible background or border and rounded corners, big enough to hold content.
    const isBox = (el) => {
      if (NON_BOX_TAGS.has(el.tagName)) return false;
      if (el.matches('[role=button], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox]')) return false;
      const s = cs(el);
      if (s.display.startsWith('inline') || s.display === 'contents') return false;
      const r = R(el);
      // in CSS px, so a 36 px bar or segmented control is not a card at 125 % when it is not one at 100 %
      if (r.width / Z < 120 || r.height / Z < 40) return false;
      const bg = rgba(s.backgroundColor)[3] > 0.04;
      const border = px(s.borderTopWidth) + px(s.borderLeftWidth) > 0 && rgba(s.borderTopColor)[3] > 0.05;
      const rounded = px(s.borderTopLeftRadius) > 0 || px(s.borderBottomRightRadius) > 0;
      return (bg || border) && (rounded || el.matches('[role=dialog], .modal, [class*="card"], [class*="panel"]'));
    };
    const boxes = all.filter((el) => !ignored(el) && isBox(el));
    stats.boxes = boxes.length;
    const boxSet = new Set(boxes);
    const nearestBox = (el) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (boxSet.has(p)) return p;
      return null;
    };
    const overlayish = (el) => !!el.closest('[data-audit-overlay], [role=tooltip], [role=menu], [role=listbox], .menu, .popover, [class*="tooltip"]');

    {
      const flagged = new Set();
      for (const el of all) {
        if (ignored(el) || srOnly(el) || overlayish(el) || el.ownerSVGElement) continue;
        const s = cs(el);
        if (s.position === 'fixed') continue;
        const r = R(el);
        // viewport (sideways only: pages scroll vertically)
        if (r.right > VW + 1 && r.left < VW) {
          const clip = clipFor(el);
          if (clip.right >= VW - 0.5 && !flagged.has(el.parentElement)) {
            let scrollable = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrolls(cs(p).overflowX)) scrollable = true;
            if (!scrollable) {
              flagged.add(el);
              add('viewport-overflow', el, inter(r, VIEW), labelOf(el), `Runs ${Math.round(r.right - VW)} px past the right edge of the ${VW} px window.`);
              continue;
            }
          }
        }
        const b = nearestBox(el);
        if (!b) continue;
        const br = R(b);
        const over = { l: br.left - r.left, t: br.top - r.top, r: r.right - br.right, b: r.bottom - br.bottom };
        const worst = Math.max(over.l, over.t, over.r, over.b);
        if (worst <= 1.5) continue;
        if (flagged.has(el.parentElement)) {
          flagged.add(el);
          continue;
        }
        // clipped on the way up (measured against that ancestor's own box)?  scrolled or sticky content is fine
        let clipper = null;
        let scrolled = false;
        let cut = null;
        for (let p = el.parentElement; p; p = p.parentElement) {
          const ps = cs(p);
          if (scrolls(ps.overflowX) || scrolls(ps.overflowY) || ps.position === 'sticky') {
            scrolled = true;
            break;
          }
          if (clipsX(ps) || clipsY(ps)) {
            const pb = paddingBox(p);
            const o = { l: clipsX(ps) ? pb.left - r.left : 0, r: clipsX(ps) ? r.right - pb.right : 0, t: clipsY(ps) ? pb.top - r.top : 0, b: clipsY(ps) ? r.bottom - pb.bottom : 0 };
            if (Math.max(o.l, o.r, o.t, o.b) > 1.5) {
              clipper = p;
              cut = o;
              break;
            }
          }
          if (p === b) break;
        }
        if (clipper) Object.assign(over, cut);
        if (scrolled) continue;
        // a decoration that bleeds on purpose (a badge pinned to a corner) is small and absolutely placed
        if (s.position === 'absolute' && r.width * r.height < 900 && !clipper) continue;
        // a resize handle or splitter straddles the edge it drags
        if (/resize|splitter|gutter|grip|handle/i.test(`${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('role') === 'separator' ? 'splitter' : ''}`)) continue;
        flagged.add(el);
        const sides = Object.entries(over)
          .filter(([, v]) => v > 1.5)
          .map(([k, v]) => `${{ l: 'left', t: 'top', r: 'right', b: 'bottom' }[k]} ${Math.round(v)} px`)
          .join(', ');
        if (clipper) add('clip-element', el, inter(r, VIEW), labelOf(el), `Cut by ${sel(clipper).split(' > ').pop()}: sticks out of its box (${sides}).`, { box: sel(b) });
        else add('card-overflow', el, inter(r, VIEW), labelOf(el), `Sticks out of its card/panel ${sel(b).split(' > ').pop()} (${sides}).`, { box: sel(b) });
      }
    }

    // ------------------------------------------------------------------------------------------ (c) overlapping text
    const scrollerCache = new Map();
    /** The nearest ancestor that actually scrolls (content larger than its box), or null. */
    const scrollerOf = (el) => {
      if (scrollerCache.has(el)) return scrollerCache.get(el);
      let out = null;
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const s = cs(p);
        if ((scrolls(s.overflowY) && p.scrollHeight > p.clientHeight + 1) || (scrolls(s.overflowX) && p.scrollWidth > p.clientWidth + 1)) {
          out = p;
          break;
        }
      }
      scrollerCache.set(el, out);
      return out;
    };
    {
      const items = [];
      for (const t of texts) {
        if (srOnly(t.el) || inkless(t.el) || t.el.closest('[data-audit-overlay]')) continue;
        const clip = textClip(t.el);
        const lines = t.lines.map((l) => inter(l, clip)).filter((l) => !empty(l));
        if (!lines.length) continue;
        items.push({ t, lines, box: union(lines) });
      }
      items.sort((a, b) => a.box.left - b.box.left);
      const seen = new Set();
      for (let i = 0; i < items.length; i++) {
        const A = items[i];
        for (let j = i + 1; j < items.length; j++) {
          const B = items[j];
          if (B.box.left >= A.box.right) break;
          if (B.box.top >= A.box.bottom || B.box.bottom <= A.box.top) continue;
          const ea = A.t.el;
          const eb = B.t.el;
          if (ea === eb) continue;
          // ancestor/descendant pairs are allowed only when the inner run is not inline flow of the outer one
          if ((ea.contains(eb) || eb.contains(ea)) && cs(ea.contains(eb) ? eb : ea).position === 'static') continue;
          // different layers (a menu or a dialog over a card): layered on purpose.  A toast over the page is not a
          // layer; toast-covers reports it.
          if (floatRoot(ea) !== floatRoot(eb)) continue;
          // Scrolled content under something placed over its scroll box (a "↓ Latest" pill over a log): the scroll
          // box clips its content, so anything outside it that overlaps that content is an overlay by construction.
          const sa = scrollerOf(ea);
          const sb = scrollerOf(eb);
          if (sa !== sb && ((sa && !sa.contains(eb)) || (sb && !sb.contains(ea)))) continue;
          let hit = null;
          for (const la of A.lines) {
            for (const lb of B.lines) {
              const x = inter(la, lb);
              if (x.right - x.left > 2 && x.bottom - x.top > 2) {
                hit = x;
                break;
              }
            }
            if (hit) break;
          }
          if (!hit) continue;
          // both under a dialog or a menu: not visible, not this page's problem
          if (covered(ea, hit) && covered(eb, hit)) continue;
          const key = sel(ea) + '|' + sel(eb);
          if (seen.has(key)) continue;
          seen.add(key);
          add('text-overlap', ea, union([A.box, B.box]), `${A.t.text.slice(0, 50)} ⟂ ${B.t.text.slice(0, 50)}`, `Text drawn over other text: "${A.t.text.slice(0, 40)}" (${sel(ea).split(' > ').pop()}) and "${B.t.text.slice(0, 40)}" (${sel(eb).split(' > ').pop()}) overlap by ${Math.round(hit.right - hit.left)}x${Math.round(hit.bottom - hit.top)} px.`, {
            other: sel(eb),
          });
        }
      }
    }

    // ------------------------------------------------------------------------------------------ (c1) toasts over content
    // Toasts and tips have a lane of their own above the status bar (components/toast.tsx); the page area gets shorter
    // while one shows.  A toast (or a toast container with something drawn in it) whose box meets a card (.wf), a
    // panel (.panel), a canvas (the field, a graph), or a dialog (the lane is layered above the backdrop, so a dialog
    // must keep clear of it: --toast-clear in theme.css) hides what is under it, however it got there.  One finding per
    // toast and covered element; a canvas inside a covered card or dialog is not repeated.
    {
      // A container (.toast-stack, .toast-lane) is judged by the toasts drawn in it, so an empty one never counts.
      const toastBoxes = [...document.querySelectorAll('.toast, [data-toast]')].filter((el) => !ignored(el) && visible(el) && !el.classList.contains('leaving'));
      if (toastBoxes.length) {
        const targets = [...document.querySelectorAll('.wf, .panel, canvas, [aria-modal="true"]')].filter((el) => {
          if (ignored(el) || !visible(el) || el.closest('.toast, .toast-stack, .toast-lane, [data-toast]')) return false;
          const r = R(el);
          return r.width / Z >= 24 && r.height / Z >= 24;
        });
        // The lane pushes the page area up by its height, so a lane taller than the page area it leaves hides most of
        // the page (two wide toasts stacked in a short window, say).  The stack's own height is the lane's final height,
        // so a lane still opening is judged by where it will end up.
        const lane = document.querySelector('.toast-lane');
        const stack = lane && lane.querySelector('.toast-stack');
        const wrap = document.querySelector('.page-wrap');
        if (lane && stack && wrap && !ignored(lane)) {
          const laneNow = R(lane).height / Z;
          const laneH = R(stack).height / Z;
          const pageH = R(wrap).height / Z - Math.max(0, laneH - laneNow);
          if (laneH > pageH) {
            const n = toastBoxes.filter((t) => stack.contains(t)).length;
            add('toast-lane-tall', stack, R(stack), `${n} toast${n === 1 ? '' : 's'}`, `The toast lane is taller than the page area it leaves: ${Math.round(laneH)} px of toasts (${n}) against ${Math.round(Math.max(0, pageH))} px of page (CSS px, ${Math.round(VH / Z)} px window). Let toasts share a row, shorten them, or show fewer at once in a short window (components/toast.tsx, .toast-stack in theme.css).`);
          }
        }
        for (const toast of toastBoxes) {
          const tr = inter(R(toast), clipFor(toast));
          if (empty(tr)) continue;
          // A toast under a full-window layer drawn above it (the run view, .ro-full) is hidden, not covering: it
          // shows when that layer closes.  Judge it by what is on top at five points inside it.
          const pts = [[0.5, 0.5], [0.15, 0.25], [0.85, 0.25], [0.15, 0.75], [0.85, 0.75]];
          const onTop = pts.some(([fx, fy]) => {
            const hit = document.elementFromPoint(tr.left + (tr.right - tr.left) * fx, tr.top + (tr.bottom - tr.top) * fy);
            return !!hit && toast.contains(hit);
          });
          if (!onTop) continue;
          const hits = [];
          for (const el of targets) {
            if (el.contains(toast)) continue;
            const x = inter(tr, inter(R(el), clipFor(el)));
            if ((x.right - x.left) / Z > 2 && (x.bottom - x.top) / Z > 2) hits.push({ el, x });
          }
          const top = hits.filter((h) => !hits.some((o) => o !== h && o.el.contains(h.el)));
          // The toast's visible words (its title and message, not the screen-reader prefix or the close button).
          const body = toast.querySelector('.toast-body') || toast;
          const words = [];
          const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement.closest('.sr-only, button')) words.push(n.textContent);
          const tText = words.join(' ').replace(/\s+/g, ' ').trim();
          for (const { el, x } of top) {
            const what = el.tagName === 'CANVAS' ? 'canvas' : el.classList.contains('wf') ? 'card' : el.getAttribute('aria-modal') === 'true' ? 'dialog' : 'panel';
            add('toast-covers', el, x, `${tText.slice(0, 60)} ⟂ ${sel(el).split(' > ').pop()}`, `A toast covers a ${what}: "${tText.slice(0, 60)}" (${sel(toast).split(' > ').pop()}) is drawn over ${sel(el).split(' > ').pop()}${contextOf(el) ? ` ("${contextOf(el)}")` : ''} by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px (CSS px). Toasts belong in the toast lane above the status bar, which pushes the page up while it shows.`, {
              toast: sel(toast),
            });
          }
        }
      }
    }

    // ------------------------------------------------------------------------------------------ (c2) overlapping chips
    // Painted small boxes (badges, chips, buttons) that run into each other, like two status pills in a crowded bar.
    {
      const chips = all
        .filter((el) => !ignored(el) && !el.ownerSVGElement && !srOnly(el) && hasPaintEarly(el))
        .map((el) => ({ el, r: inter(R(el), textClip(el)) }))
        .filter(({ r }) => !empty(r) && (r.right - r.left) / Z <= 420 && (r.bottom - r.top) / Z <= 90);
      chips.sort((a, b) => a.r.left - b.r.left);
      const seen = new Set();
      for (let i = 0; i < chips.length; i++) {
        const A = chips[i];
        for (let j = i + 1; j < chips.length; j++) {
          const B = chips[j];
          if (B.r.left >= A.r.right - 1) break;
          if (B.r.top >= A.r.bottom - 1 || B.r.bottom <= A.r.top + 1) continue;
          if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
          if (floatRoot(A.el) !== floatRoot(B.el)) continue;
          const x = inter(A.r, B.r);
          if ((x.right - x.left) / Z < 1.5 || (x.bottom - x.top) / Z < 3) continue;
          // stacked on purpose (an avatar group, a segmented control's thumb): skip negative margins and absolute boxes
          if (px(cs(B.el).marginLeft) < 0 || px(cs(A.el).marginRight) < 0 || cs(A.el).position === 'absolute' || cs(B.el).position === 'absolute') continue;
          if (covered(A.el, x) && covered(B.el, x)) continue;
          const key = sel(A.el) + '|' + sel(B.el);
          if (seen.has(key)) continue;
          seen.add(key);
          add('chip-overlap', A.el, union([A.r, B.r]), `${labelOf(A.el).slice(0, 30)} ⟂ ${labelOf(B.el).slice(0, 30)}`, `Two boxes run into each other: ${sel(A.el).split(' > ').pop()} and ${sel(B.el).split(' > ').pop()} overlap by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px (CSS px).`, { other: sel(B.el) });
        }
      }
    }

    // ------------------------------------------------------------------------------------------ (d) spacing and alignment
    const inFlowKids = (el) =>
      [...el.children].filter((c) => {
        if (!allSet.has(c) || ignored(c)) return false;
        const s = cs(c);
        return s.position !== 'absolute' && s.position !== 'fixed' && !srOnly(c);
      });
    // "Ink": what you actually see of an element (its text, icons, controls, and boxes with a background or border).
    const REPLACED = new Set(['svg', 'SVG', 'IMG', 'CANVAS', 'VIDEO', 'INPUT', 'SELECT', 'TEXTAREA', 'IFRAME']);
    const hasPaint = (el) => {
      const s = cs(el);
      return rgba(s.backgroundColor)[3] > 0.04 || (s.backgroundImage && s.backgroundImage !== 'none') || (px(s.borderTopWidth) + px(s.borderLeftWidth) + px(s.borderBottomWidth) > 0 && rgba(s.borderTopColor)[3] > 0.05);
    };
    /**
     * The cut that the boxes from `el` up to `stop` (both included) put on `el`'s content: each one's padding box on
     * the axes where it hides what overflows (overflow hidden or clip, or contain: paint).  A scroll box (overflow auto
     * or scroll) does not cut on its scrolling axis, and nothing around it does either: its rows go on past its edge
     * and are reached by scrolling, so they stay ink, as a scrolled list's rows always have.  An absolutely placed box
     * skips the static boxes between it and its containing block, as it does when painted (`stop` too, when that block
     * is above it).  Clips above `stop` (the
     * viewport, the card's own overflow) are left out: they are other checks' business.
     */
    const clipWithin = (el, stop) => {
      let c = { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 };
      let scrolledX = false;
      let scrolledY = false;
      for (let e = el, i = 0; e && e !== document.body && e !== document.documentElement && i < 40; i++) {
        const s = cs(e);
        scrolledX ||= scrolls(s.overflowX);
        scrolledY ||= scrolls(s.overflowY);
        const cx = clipsX(s) && !scrolledX;
        const cy = clipsY(s) && !scrolledY;
        if (cx || cy) {
          const pb = paddingBox(e);
          c = inter(c, { left: cx ? pb.left : -1e9, right: cx ? pb.right : 1e9, top: cy ? pb.top : -1e9, bottom: cy ? pb.bottom : 1e9 });
        }
        if (e === stop || s.position === 'fixed') break;
        let p = e.parentElement;
        if (s.position === 'absolute') {
          while (p && p !== stop && p !== document.body && cs(p).position === 'static' && cs(p).transform === 'none') p = p.parentElement;
          // its containing block is above `stop`, so no box from here to `stop` cuts it
          if (p === stop && cs(p).position === 'static' && cs(p).transform === 'none') break;
        }
        e = p;
      }
      return c;
    };
    /**
     * A text run's ink inside `stop`: the part of each line box that shows through the clips from the text up to
     * `stop`.  A line that -webkit-line-clamp with overflow: hidden (or any overflow: hidden box) hides entirely is not
     * ink: its line box is still reported, but nothing of it is painted.  A line clamp without overflow: hidden paints
     * the lines after the clamp, so they stay ink, and so do the rows of a scroll box past its edge.  Null when no line
     * shows.
     */
    const shownBox = (t, stop) => {
      const c = clipWithin(t.el, stop);
      if (c.left <= -1e9 && c.top <= -1e9 && c.right >= 1e9 && c.bottom >= 1e9) return t.box;
      return union(t.lines.map((l) => inter(l, c)).filter((r) => !empty(r)));
    };
    const inkCache = new Map();
    const inkOf = (el) => {
      if (inkCache.has(el)) return inkCache.get(el);
      const rs = [];
      for (const t of texts) if (el === t.el || el.contains(t.el)) rs.push(shownBox(t, el));
      for (const d of [el, ...el.querySelectorAll('*')]) {
        if (!allSet.has(d) || d.ownerSVGElement) continue;
        if (REPLACED.has(d.tagName) || hasPaint(d)) rs.push(R(d));
      }
      const out = union(rs);
      inkCache.set(el, out);
      return out;
    };
    const ATOMIC = 'button, a, input, select, textarea, [role=button], [role=tab], svg, img, canvas, table, pre, ul, ol';
    const stackedKids = (el) => {
      const kids = inFlowKids(el)
        .filter((k) => R(k).height > 0.5)
        .map((k) => ({ k, r: R(k) }))
        .sort((a, b) => a.r.top - b.r.top);
      for (let i = 1; i < kids.length; i++) if (kids[i].r.top < kids[i - 1].r.bottom - 1) return null;
      return kids;
    };
    /** The visual rows of a card: its stacked children, descending into unpainted column wrappers. */
    const rowsOf = (el, depth = 0) => {
      const kids = stackedKids(el);
      if (!kids || kids.length < 1) return [el];
      const out = [];
      for (const { k } of kids) {
        const ownText = [...k.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data));
        const sub = depth < 6 && !ownText && !k.matches(ATOMIC) && !hasPaint(k) ? stackedKids(k) : null;
        if (sub && sub.length >= 1) out.push(...rowsOf(k, depth + 1));
        else out.push(k);
      }
      return out;
    };
    const cssPx = (v) => Math.round(v / Z);
    /** Each element's own text runs (text nodes directly in it), by element. */
    const ownTextBoxes = new Map();
    /** Each element's own text, line by line (one rect per line box a text node takes), by element. */
    const ownTextLines = new Map();
    for (const t of texts) {
      if (!ownTextBoxes.has(t.el)) ownTextBoxes.set(t.el, []);
      ownTextBoxes.get(t.el).push(t.box);
      if (!ownTextLines.has(t.el)) ownTextLines.set(t.el, []);
      ownTextLines.get(t.el).push(...t.lines);
    }
    /**
     * Whether an element with text of its own sets its inline content on more than one line: the line tops of that
     * text and of its inline children (a log line's time, level, and source spans) are more than 4 CSS px apart.
     */
    const inlineWraps = (el, kids) => {
      const lines = ownTextLines.get(el);
      if (!lines) return false;
      const tops = lines.map((l) => l.top);
      for (const k of kids) if (cs(k).display.startsWith('inline')) for (const r of k.getClientRects()) if (r.width > 0.5) tops.push(r.top);
      return Math.max(...tops) - Math.min(...tops) > 4 * zAt(el);
    };
    {
      for (const b of boxes) {
        if (covered(b) || b.ownerSVGElement) continue;
        // layout px inside a scaled Dashboard grid (zAt): every row of a box shares its Fit to window scale
        const Z = zAt(b);
        const s = cs(b);
        const kids = inFlowKids(b);
        if (!kids.length) continue;
        const inner = paddingBox(b);
        const U = union(kids.map((k) => R(k)));
        if (!U) continue;
        // All four sides are measured to the box's own text as well as to its children: in a log line ("<time> ! [src]"
        // spans, then the message as plain text), the message is content, not padding.
        const UV = union([U, ...(ownTextBoxes.get(b) ?? [])]);
        // When that inline content wraps, its lines are line boxes that span the content box: where a line breaks is
        // not padding, so the ragged side (the right of left-aligned text, the left of right-aligned text) is measured
        // to the content edge, the way a block child is measured by its box and not by its last word.  The text's own
        // extent is left out on that side: a space where a pre-wrap line breaks hangs past the content edge.
        const UH = { left: UV.left, right: UV.right };
        if (inlineWraps(b, kids)) {
          const align = s.textAlign;
          if (align === 'right' || align === 'end') UH.left = Math.min(U.left, inner.left + px(s.paddingLeft) * Z);
          else if (align !== 'center') UH.right = Math.max(U.right, inner.right - px(s.paddingRight) * Z);
        }
        const L = (UH.left - inner.left) / Z;
        const Rt = (inner.right - UH.right) / Z;
        const T = (UV.top - inner.top) / Z;
        const Bt = (inner.bottom - UV.bottom) / Z;
        const scrollY = scrolls(s.overflowY) && b.scrollHeight > b.clientHeight + 1;
        const name = labelOf(b).slice(0, 60);
        const data = { padding: { left: Math.round(L), right: Math.round(Rt), top: Math.round(T), bottom: Math.round(Bt) } };
        // a side at 0 is a full-bleed child (a header bar, a divider): not padding
        // An icon button on the tighter side (a close ×, a settings gear in a panel head) carries its own inner space:
        // its glyph lines up optically, so a smaller box inset there is on purpose.
        const tightLeft = L < Rt;
        const edgeX = tightLeft ? UH.left : UH.right;
        const iconButtonAtEdge = [...b.querySelectorAll('button, [role=button], a[href]')].some((x) => {
          if (!allSet.has(x)) return false;
          const xr = R(x);
          return xr.width / Z <= 44 && xr.height / Z <= 44 && Math.abs((tightLeft ? xr.left : xr.right) - edgeX) <= 2 * Z;
        });
        if (Math.abs(L - Rt) > 4 && Math.max(L, Rt) <= 40 && L > 0.5 && Rt > 0.5 && !iconButtonAtEdge)
          add('padding-asym', b, R(b), name, `Left/right inner padding differ: ${Math.round(L)} px vs ${Math.round(Rt)} px (CSS px).`, data);
        // A scroll box (overflow-y auto / scroll) that fills its card shows its rows from the top; while they are
        // shorter than the box, the room under the last row is unused list space, not bottom padding.
        const listRoom = scrolls(s.overflowY) && Bt > T;
        if (!scrollY && !listRoom && Math.abs(T - Bt) > 6 && Math.max(T, Bt) <= 48 && T > 0.5 && Bt > 0.5 && kids.length > 1)
          add('padding-asym-v', b, R(b), name, `Top/bottom inner padding differ: ${Math.round(T)} px vs ${Math.round(Bt)} px (CSS px).`, data);
        // Padding under 8 px, measured to the ink (menu items and list rows carry their own padding).  A selection item
        // (a menu item, a list option, a tab, a radio, a pill of a segmented control) paints its hover, focus, or
        // selected background inset from its menu or track on purpose: in a menu, list box, tab list, or radio group, or
        // in a track (a short box whose in-flow children are two or more such items or buttons on one row), the item
        // counts by its text and icons, not by that highlight.
        const ITEM = '[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=tab], [role=radio]';
        const kidTops = kids.map((k) => R(k).top);
        const track = kids.length >= 2 && R(b).height / Z <= 56 && kids.every((k) => k.matches(`button, ${ITEM}`)) && Math.max(...kidTops) - Math.min(...kidTops) <= 2 * Z;
        const chooser = track || b.matches('[role=menu], [role=listbox], [role=tablist], [role=radiogroup], .menu');
        const contentInk = (k) => {
          const rs = [];
          for (const t of texts) if (k === t.el || k.contains(t.el)) rs.push(shownBox(t, k));
          for (const d of k.querySelectorAll('*')) if (allSet.has(d) && !d.ownerSVGElement && (REPLACED.has(d.tagName) || hasPaint(d))) rs.push(R(d));
          return union(rs) || inkOf(k);
        };
        const ink = union(kids.map((k) => (chooser && k.matches(`button, ${ITEM}`) ? contentInk(k) : inkOf(k))));
        if (ink) {
          const iL = (ink.left - inner.left) / Z;
          const iR = (inner.right - ink.right) / Z;
          const iT = (ink.top - inner.top) / Z;
          const iB = (inner.bottom - ink.bottom) / Z;
          const sides = [
            ['left', iL],
            ['right', iR],
            ['top', scrollY ? 99 : iT],
            ['bottom', scrollY ? 99 : iB],
          ].filter(([, v]) => v > 0.5 && v < 7.5);
          if (sides.length) add('padding-small', b, R(b), name, `Content sits under 8 px from the edge: ${sides.map(([k, v]) => `${k} ${Math.round(v)} px`).join(', ')} (CSS px).`, { ...data, ink: { left: Math.round(iL), right: Math.round(iR), top: Math.round(iT), bottom: Math.round(iB) } });
        }
        // vertical rhythm and left alignment of the card's rows
        // Header and footer bars bound the card; the rhythm is about the rows between them.  Only the first and last
        // rows can be such bars: a heading in the middle of the card (a section title over its group) is a row, so the
        // gap before it is measured to it, and the gap after it is left out as a label's.
        const EDGE = /(^|[-_ ])(head|header|title|actions|foot|footer|toolbar)([-_ ]|$)/i;
        const edgeRow = (r) => /^(HEADER|FOOTER)$/.test(r.tagName) || EDGE.test(typeof r.className === 'string' ? r.className : '');
        const rows = overlayish(b) ? [] : rowsOf(b).filter((r) => allSet.has(r) && r !== b).sort((a, c) => R(a).top - R(c).top);
        while (rows.length && edgeRow(rows[0])) rows.shift();
        while (rows.length && edgeRow(rows[rows.length - 1])) rows.pop();
        if (rows.length >= 3 && !scrollY) {
          const rr = rows.map((r) => ({ r, box: R(r) })).sort((a, c) => a.box.top - c.box.top);
          const gaps = [];
          let ok = true;
          for (let i = 1; i < rr.length; i++) {
            const g = (rr[i].box.top - rr[i - 1].box.bottom) / Z;
            if (g < -1) ok = false;
            gaps.push(Math.round(g));
          }
          // The rhythm is the gaps between groups.  Left out: the gap after a label, heading, or hint (it belongs to the
          // control under it: "STEP 1 · CHOOSE" over its select), rows that touch or nearly touch (a list with
          // dividers, a bar with its scale), and big gaps (a spacer or a footer pushed down on purpose).  A tight gap
          // after a control (a status line jammed 5 px under the buttons while the other groups are 14 px apart) counts.
          const LABELISH = /(^|[-_ ])(label|legend|title|heading|head|caption|eyebrow|kicker|hint|help|desc|sub|note|step-num|overline)([-_ ]|$)/i;
          const labelish = (el) => {
            if (/^(LABEL|LEGEND|H1|H2|H3|H4|H5|H6|DT)$/.test(el.tagName) && !el.querySelector('input, select, textarea, button')) return true;
            const cls = `${typeof el.className === 'string' ? el.className : ''} ${el.id || ''}`;
            if (LABELISH.test(cls)) return true;
            const rr0 = R(el);
            return rr0.height / Z <= 20 && !el.querySelector('button, input, select, textarea, svg, img, canvas') && !el.matches(ATOMIC) && /[\p{L}\p{N}]/u.test(el.textContent || '');
          };
          const inner2 = [];
          for (let i = 1; i < rr.length; i++) {
            const g = gaps[i - 1];
            if (g <= 3 || g > 64 || labelish(rr[i - 1].r)) continue;
            inner2.push(g);
          }
          if (ok && inner2.length >= 2) {
            const min = Math.min(...inner2);
            const max = Math.max(...inner2);
            if (max - min > 6 && max >= 1.5 * min && rows.length >= 4)
              add('gap-uneven', b, R(b), name, `Uneven vertical rhythm between the groups of this card: gaps [${inner2.join(', ')}] px between groups (all row gaps [${gaps.join(', ')}], CSS px).`, {
                gaps,
                rhythm: inner2,
                children: rr.map((x) => (sel(x.r).split(' > ').pop() + ' "' + labelOf(x.r).slice(0, 24) + '"').trim()),
              });
          }
          // Horizontal alignment of the rows: one row centered among left-aligned rows (or the reverse).  Every row is
          // judged inside the frame it sits in.  A painted row (a status box) is judged by its content inside its own
          // padding.  An unpainted row that fills the width its parent gives it (a block row, a stretched flex item) is
          // judged by its ink inside its own border box (its own padding, like a list's indent, still shows where its
          // text sits): the padding of the wrappers around it (a log's 8 px inset) is not centering, and measured against the card a wrapped left-aligned row reads as centered (the same inset on both
          // sides) next to a painted row measured inside its padding.  Other unpainted rows (a block centered by
          // margin: auto, a shrink-wrapped item) are judged by their ink inside the card, where their placement shows.
          // A painted row whose content is placed by data (a meter, a progress bar, a slider track, or a bar whose only
          // children are absolutely positioned, like an aim bar's marker at 50 % + tx) is judged by its own box inside
          // the card.  A painted button that fills the width its parent gives it (a full-width "Hold to run" bar, a block
          // "Continue") spans the row like its siblings do: its label is centered by the button convention, not a row
          // placed in the middle, so it counts as full width.  A painted box that is not a button (a centered status
          // line) and a button that does not fill its row are judged as above.
          const BUTTONISH = 'button, [role=button], input[type=button], input[type=submit], input[type=reset]';
          const contentBox = (el) => {
            const pb = paddingBox(el);
            const st = cs(el);
            return { left: pb.left + px(st.paddingLeft) * Z, right: pb.right - px(st.paddingRight) * Z, top: pb.top, bottom: pb.bottom };
          };
          const bc = contentBox(b);
          // The row's border box spans its parent's content box (clientWidth: without a scrollbar), within 1 CSS px.
          const fillsParent = (el) => {
            const p = el.parentElement;
            if (!p || !p.clientWidth) return false;
            const ps = cs(p);
            const left = paddingBox(p).left + px(ps.paddingLeft) * Z;
            const right = paddingBox(p).left + (p.clientWidth - px(ps.paddingRight)) * Z;
            const r = R(el);
            return Math.abs(r.left - left) <= Z && Math.abs(right - r.right) <= Z;
          };
          const kinds = rr
            .map((x) => {
              let painted = hasPaint(x.r);
              if (painted && x.r.matches(BUTTONISH) && fillsParent(x.r)) return { x, ink: R(x.r), kind: 'full' };
              let placed = false;
              let ink;
              const ownText = [...x.r.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data));
              const placedOnly = [...x.r.children].some((k) => allSet.has(k)) && !inFlowKids(x.r).length && !ownText;
              if (painted && (x.r.matches('[role=meter], [role=progressbar], [role=slider]') || placedOnly)) {
                ink = R(x.r);
                painted = false;
                placed = true;
              } else if (painted) {
                const rs = [...x.r.children].filter((k) => allSet.has(k)).map((k) => inkOf(k));
                for (const t of texts) if (t.el === x.r) rs.push(shownBox(t, x.r));
                ink = union(rs);
              } else ink = inkOf(x.r);
              if (!ink) return null;
              // A list's left padding holds its markers, so its text is judged inside its content box (a wrapped
              // numbered list would otherwise read as centered: 18 px indent on the left, wrap slack on the right).
              const C = painted || x.r.matches('ol, ul') ? contentBox(x.r) : !placed && fillsParent(x.r) ? R(x.r) : bc;
              const lg = (ink.left - C.left) / Z;
              const rg = (C.right - ink.right) / Z;
              const w = (C.right - C.left) / Z;
              if (w <= 0 || (ink.right - ink.left) / Z > w * 0.9) return { x, ink, kind: 'full' };
              const kind = Math.abs(lg - rg) <= 6 && lg > 12 ? 'center' : lg <= 4 ? 'left' : rg <= 4 ? 'right' : 'other';
              return { x, ink, kind, lg, rg };
            })
            .filter(Boolean);
          const nLeft = kinds.filter((k) => k.kind === 'left').length;
          const nCenter = kinds.filter((k) => k.kind === 'center').length;
          for (const k of kinds) {
            const odd = (k.kind === 'center' && nLeft >= 2 && nCenter <= Math.max(1, nLeft / 3)) || (k.kind === 'left' && nCenter >= 2 && nLeft <= Math.max(1, nCenter / 3));
            if (!odd) continue;
            add(
              'align-inconsistent',
              k.x.r,
              inter(k.ink, R(b)),
              labelOf(k.x.r).slice(0, 80),
              k.kind === 'center'
                ? `This row is centered (${Math.round(k.lg)} px | ${Math.round(k.rg)} px) while ${nLeft} sibling rows in "${name.slice(0, 40)}" are left-aligned (CSS px).`
                : `This row is left-aligned while ${nCenter} sibling rows in "${name.slice(0, 40)}" are centered.`,
              { kind: k.kind, box: sel(b) },
            );
          }
        }
      }
      // icon + text rows: vertical centers
      const range = document.createRange();
      const directTextBox = (el) => {
        const rs = [];
        for (const n of el.childNodes)
          if (n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data)) {
            range.selectNodeContents(n);
            rs.push(...[...range.getClientRects()].map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })));
          }
        return rs;
      };
      const isIcon = (c) => {
        if (c.tagName === 'svg' || c.tagName === 'SVG' || c.tagName === 'IMG') return true;
        const r = R(c);
        if (r.width > 48 * zAt(c) || r.height > 48 * zAt(c)) return false;
        if ((c.textContent || '').trim().replace(/[^\p{L}\p{N}]/gu, '').length) return false;
        return !!c.querySelector('svg, img') || /icon|chip|dot|glyph/i.test(c.className?.baseVal ?? c.className ?? '');
      };
      for (const el of all) {
        if (ignored(el) || srOnly(el)) continue;
        const s = cs(el);
        const rowFlex = (s.display === 'flex' || s.display === 'inline-flex') && !s.flexDirection.startsWith('column');
        if (!rowFlex) continue;
        const Z = zAt(el); // layout px inside a scaled Dashboard grid
        const kids = [...el.children].filter((c) => allSet.has(c) && cs(c).position !== 'absolute');
        const icon = kids.find(isIcon);
        if (!icon) continue;
        // the text next to the icon: the following text-bearing sibling, or text directly in the row
        let lines = [];
        const idx = kids.indexOf(icon);
        const sib = kids.slice(idx + 1).find((c) => /[\p{L}\p{N}]/u.test(c.textContent || '')) || kids.slice(0, idx).reverse().find((c) => /[\p{L}\p{N}]/u.test(c.textContent || ''));
        if (sib) lines = texts.filter((t) => sib.contains(t.el) || sib === t.el).flatMap((t) => t.lines);
        if (!lines.length) lines = directTextBox(el);
        if (!lines.length) continue;
        const ir = R(icon);
        const ic = (ir.top + ir.bottom) / 2;
        const block = union(lines);
        const first = lines.reduce((a, b) => (b.top < a.top ? b : a));
        const bc = (block.top + block.bottom) / 2;
        const fc = (first.top + first.bottom) / 2;
        const d = Math.min(Math.abs(ic - bc), Math.abs(ic - fc));
        if (d <= 2 * Z) continue;
        // next to a text block much taller than the icon, the icon may sit at the top on purpose: only flag it when it
        // starts above the text or below the first line
        if (block.bottom - block.top > (ir.bottom - ir.top) * 1.3 && ir.top >= block.top - 3 * Z && ir.top <= first.bottom) continue;
        // next to a title and a description (two or more lines), an icon set flush with the top of the text is a
        // deliberate top alignment, not a miss
        const lineTops = new Set(lines.map((l) => Math.round(l.top / (4 * Z))));
        if (lineTops.size >= 2 && Math.abs(ir.top - block.top) <= 3 * Z) continue;
        if (covered(el)) continue;
        add('icon-misalign', el, union([ir, block]), labelOf(el).slice(0, 60), `Icon and text are not centered on each other: centers ${Math.round(d)} px apart (icon ${Math.round(ir.width)}x${Math.round(ir.height)} px, text ${Math.round(block.bottom - block.top)} px tall).`, {
          offset: Math.round(d),
        });
      }
    }

    // ------------------------------------------------------------------------------------------ (e) font size, (g) contrast
    {
      const seenF = new Set();
      const seenC = new Set();
      for (const t of texts) {
        const el = t.el;
        if (srOnly(el) || ignored(el)) continue;
        const clip = textClip(el);
        if (empty(inter(t.box, clip))) continue;
        if (covered(el, t.box)) continue;
        const s = cs(el);
        const fpx = px(s.fontSize);
        if (fpx * Z < 11 && !seenF.has(el)) {
          seenF.add(el);
          add('font-small', el, t.box, t.text, `Font size ${Math.round(fpx * Z * 10) / 10} px (CSS ${fpx} px) is under 11 px.`, { fontPx: fpx * Z });
        }
        if (seenC.has(el)) continue;
        seenC.add(el);
        if (el.closest(':disabled, [aria-disabled="true"], .disabled')) continue;
        const fg0 = rgba(s.color);
        if (fg0[3] === 0) continue;
        const bg = bgOf(el);
        if (!bg) continue;
        const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * opacityOf(el)], bg);
        const cr = ratio(fg, bg);
        const bold = (parseInt(s.fontWeight, 10) || 400) >= 700;
        const large = fpx >= 24 || (bold && fpx >= 18.66);
        const need = large ? 3 : 4.5;
        if (cr + 0.005 < need)
          add('contrast', el, t.box, t.text, `Contrast ${cr.toFixed(2)}:1 (needs ${need}:1): text ${hex(fg)} on ${hex(bg)}${large ? ' (large text)' : ''}.`, { ratio: Math.round(cr * 100) / 100, fg: hex(fg), bg: hex(bg) });
      }
    }

    // ------------------------------------------------------------------------------------------ (f) target size
    {
      const TARGET = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=switch], [role=radio], [role=option], [role=slider], [role=link], [tabindex]:not([tabindex="-1"])';
      const targets = all.filter((el) => el.matches(TARGET) && !ignored(el) && !srOnly(el));
      const tset = new Set(targets);
      const effective = (el) => {
        // a checkbox or radio inside its label: the label is the target
        if (el.matches('input[type=checkbox], input[type=radio]')) {
          const lab = el.closest('label');
          if (lab && allSet.has(lab)) return lab;
        }
        return el;
      };
      const rects = targets.map((el) => ({ el, r: R(effective(el)) }));
      // the first other target within rad of (cx, cy), named in the finding so the reader can see what is too close
      const near = (cx, cy, rad, self) => {
        for (const o of rects) {
          if (o.el === self || o.el.contains(self) || self.contains(o.el)) continue;
          const r = o.r;
          const dx = Math.max(r.left - cx, 0, cx - r.right);
          const dy = Math.max(r.top - cy, 0, cy - r.bottom);
          if (dx * dx + dy * dy < rad * rad) return o.el;
        }
        return null;
      };
      for (const el of targets) {
        if (el.matches('input[type=range]')) continue;
        // targets inside another target count once (the outer one)
        let p = el.parentElement;
        let inside = false;
        for (; p && p !== document.body; p = p.parentElement) if (tset.has(p)) inside = true;
        if (inside) continue;
        const e = effective(el);
        const r = R(e);
        const w = r.width / Z;
        const h = r.height / Z;
        if (w >= 24 - 0.01 && h >= 24 - 0.01) continue;
        // inline link inside a sentence: exempt (WCAG 2.5.8 inline exception)
        if (el.tagName === 'A' && cs(el).display.startsWith('inline') && el.parentElement && /[\p{L}]/u.test([...el.parentElement.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(''))) continue;
        if (empty(inter(r, clipFor(e)))) continue;
        if (covered(e)) continue;
        // spacing exception: a 24 px circle centered on it touches no other target
        const cx = (r.left + r.right) / 2;
        const cy = (r.top + r.bottom) / 2;
        const nb = near(cx, cy, 12 * Z, el);
        if (!nb) continue;
        add('target-small', el, r, labelOf(el), `Click target ${Math.round(w)}x${Math.round(h)} px (CSS) is under 24x24 and has neighbors within 12 px (for example ${sel(nb).split(' > ').pop()}).`, { size: [Math.round(w), Math.round(h)], neighbor: sel(nb) });
      }
    }

    // ------------------------------------------------------------------------------------------ canvas labels
    {
      const reg = globalThis.__kineticCanvasText || {};
      for (const c of document.querySelectorAll('canvas[data-audit-id]')) {
        if (!allSet.has(c) && !visible(c)) continue;
        const e = reg[c.dataset.auditId];
        if (!e || !e.items || !e.items.length || !c.width || !c.height) continue;
        stats.canvases++;
        stats.canvasItems += e.items.length;
        const cr = R(c);
        const Z = zAt(c); // visual px per layout px (CSS px), with the Dashboard's Fit to window scale
        const k = cr.width / c.width; // backing px -> visual px
        const kc = (c.clientWidth || cr.width / Z) / c.width; // backing px -> CSS px
        const toV = (it) => ({ left: cr.left + it.x * k, top: cr.top + it.y * k, right: cr.left + (it.x + it.w) * k, bottom: cr.top + (it.y + it.h) * k });
        const items = e.items.map((it, idx) => ({ it, idx, v: it.kind === 'seg' ? null : toV(it) }));
        // labels: semantic (src != probe) win over the generic probe copy of the same draw
        const sem = e.items.filter((i) => i.kind === 'text' && i.src !== 'probe');
        const labels = [];
        for (const L of items) {
          const it = L.it;
          if (it.kind !== 'text') continue;
          if (it.src === 'probe' && sem.some((s) => s.text === it.text && Math.abs(s.x - it.x) < 2 / kc && Math.abs(s.y - it.y) < 2 / kc)) continue;
          if (labels.some((l) => l.it.text === it.text && Math.abs(l.it.x - it.x) < 1 && Math.abs(l.it.y - it.y) < 1)) continue;
          labels.push(L);
        }
        const marks = items.filter(({ it }) => it.kind === 'mark' || (it.kind === 'fill' && it.w * kc <= 26 && it.h * kc <= 26 && it.w * kc >= 2 && it.h * kc >= 2));
        const opaque = items.filter(({ it }) => it.kind === 'fill' && (it.a ?? 0) >= 0.85);
        // Lines as the canvas draws them: each cut to its clip region (__kineticAuditClips), so a chart line clipped at
        // the plot's edge is not seen running under the axis labels outside it.
        const segs = [];
        for (const S of items) {
          if (S.it.kind !== 'seg') continue;
          const c = S.it.clip ? clipSegment(S.it.x, S.it.y, S.it.x2, S.it.y2, S.it.clip) : [S.it.x, S.it.y, S.it.x2, S.it.y2];
          if (c && Math.hypot(c[2] - c[0], c[3] - c[1]) * kc >= 4) segs.push({ ...S, xy: c });
        }
        const cname = (c.getAttribute('aria-label') || contextOf(c) || 'canvas').slice(0, 50);
        const seen = new Set();
        const once = (key) => (seen.has(key) ? false : (seen.add(key), true));
        const deflate = (r, d) => ({ left: r.left + d, top: r.top + d, right: r.right - d, bottom: r.bottom - d });
        const contains = (o, i) => o.left <= i.left + 0.5 && o.top <= i.top + 0.5 && o.right >= i.right - 0.5 && o.bottom >= i.bottom - 0.5;
        // Each label's background: the last opaque fill drawn before it that contains it.  Anything drawn before that
        // background is hidden under it, so it cannot collide with the label.  A label covered by a LATER opaque fill is
        // itself hidden.
        for (const L of labels) {
          L.bg = -1;
          for (const f of opaque) if (f.idx < L.idx && contains(f.v, L.v)) L.bg = Math.max(L.bg, f.idx);
          L.hiddenBy = opaque.find((f) => f.idx > L.idx && area(inter(f.v, L.v)) >= 0.5 * area(L.v)) || null;
          L.covered = covered(c, L.v);
          L.inBadge = items.some((f) => (f.it.kind === 'fill' || f.it.kind === 'mark') && f.v && f.v.right - f.v.left <= 30 * Z && f.v.bottom - f.v.top <= 30 * Z && contains(f.v, L.v));
        }
        const live = labels.filter((L) => !L.covered);
        for (let i = 0; i < live.length; i++) {
          const A = live[i];
          const cssBox = { l: A.it.x * kc, t: A.it.y * kc, r: (A.it.x + A.it.w) * kc, b: (A.it.y + A.it.h) * kc };
          const cw = c.width * kc;
          const ch = c.height * kc;
          if ((cssBox.l < -0.5 || cssBox.t < -0.5 || cssBox.r > cw + 0.5 || cssBox.b > ch + 0.5) && once('out' + A.it.text))
            add('canvas-label-outside', c, inter(A.v, cr), A.it.text, `Canvas label "${A.it.text}" runs outside its canvas (${cname}) and is cut.`, { src: A.it.src });
          // the PNG export dialog's preview is drawn at 0.5x on purpose: its text size is the PNG's, not the screen's
          if (A.it.px && A.it.px * k < 10 - 0.01 && !c.matches('[data-export-preview]') && once('small' + A.it.text))
            add('canvas-label-small', c, A.v, A.it.text, `Canvas label "${A.it.text}" is ${Math.round(A.it.px * k * 10) / 10} px on screen (under 10 px) in ${cname}.`, { src: A.it.src });
          if (A.hiddenBy) {
            if (once('hid' + A.it.text))
              add('canvas-label-hidden', c, A.v, A.it.text, `Canvas label "${A.it.text}" is drawn under an opaque box (${Math.round((A.hiddenBy.v.right - A.hiddenBy.v.left) / Z)}x${Math.round((A.hiddenBy.v.bottom - A.hiddenBy.v.top) / Z)} px) in ${cname}.`, { src: A.it.src });
            continue;
          }
          const under = (X) => X.idx < A.bg; // under this label's own background
          for (let j = i + 1; j < live.length; j++) {
            const B = live[j];
            if (B.hiddenBy || under(B) || A.idx < B.bg) continue;
            const x = inter(deflate(A.v, 0.5), deflate(B.v, 0.5));
            if (x.right - x.left > 1 && x.bottom - x.top > 1) {
              if (once('ll' + [A.it.text, B.it.text].sort().join('|')))
                add('canvas-label-overlap', c, union([A.v, B.v]), `${A.it.text} ⟂ ${B.it.text}`, `Canvas labels collide in ${cname}: "${A.it.text}" and "${B.it.text}" overlap by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px.`, {
                  src: [A.it.src, B.it.src],
                });
              continue;
            }
            // Crowded: the glyphs (tight ink boxes) of two labels nearly touch, like "AUDIENCE" running into the "D"
            // column letter.  Lines of one legend or info box share a background and are spaced on purpose.
            // A glyph in its own badge ("S" in a circle) next to its caption is an icon and text pair, spaced on purpose.
            if ((A.bg >= 0 && A.bg === B.bg) || A.inBadge || B.inBadge) continue;
            const dx = Math.max(B.v.left - A.v.right, A.v.left - B.v.right, 0);
            const dy = Math.max(B.v.top - A.v.bottom, A.v.top - B.v.bottom, 0);
            const gap = Math.hypot(dx, dy) / Z;
            // Two labels on one line (they share most of their height) read as one phrase when the space between them
            // is under about one em, like "AUDIENCE" in the row of column letters next to "D".
            const shareLine = dy === 0 && Math.min(A.v.bottom, B.v.bottom) - Math.max(A.v.top, B.v.top) >= 0.5 * Math.min(A.v.bottom - A.v.top, B.v.bottom - B.v.top);
            // A label from another layer that joins a row of labels (a field drawing's "AUDIENCE" in the row of tile
            // letters) needs two em to read as separate.
            const em = (Math.max(A.it.px || 0, B.it.px || 0) * k) / Z;
            const limit = shareLine && em > 0 ? Math.max(CROWD_PX, A.it.src !== B.it.src ? 2 * em : em) : CROWD_PX;
            if (gap < limit && once('lc' + [A.it.text, B.it.text].sort().join('|')))
              add('canvas-label-crowded', c, union([A.v, B.v]), `${A.it.text} ⟂ ${B.it.text}`, `Canvas labels nearly touch in ${cname}: "${A.it.text}" and "${B.it.text}" are ${Math.round(gap * 10) / 10} px apart (under ${Math.round(limit * 10) / 10} px${limit > CROWD_PX ? `, ${A.it.src !== B.it.src ? 'two em for labels of different layers' : 'one em'} on a shared line` : ''}).`, {
                src: [A.it.src, B.it.src],
                gap: Math.round(gap * 10) / 10,
              });
          }
          for (const M of marks) {
            if (under(M)) continue;
            const m = M.v;
            // the label's own badge or pill (contains the label, or drawn just before it under its center and about as
            // big as the label).  A small dot drawn just before a label, in the middle of it (an aim point under
            // "UP 42-45"), is a collision, not a badge.
            if (contains(m, A.v)) continue;
            const acx = (A.v.left + A.v.right) / 2;
            const acy = (A.v.top + A.v.bottom) / 2;
            const badgeSized = m.right - m.left >= (A.v.right - A.v.left) * 0.8 && m.bottom - m.top >= (A.v.bottom - A.v.top) * 0.8;
            if (badgeSized && M.idx < A.idx && A.idx - M.idx <= 4 && acx >= m.left && acx <= m.right && acy >= m.top && acy <= m.bottom) continue;
            const x = inter(deflate(A.v, 0.5), m);
            if (x.right - x.left > 1 && x.bottom - x.top > 1 && once('lm' + A.it.text + '|' + Math.round(m.left) + ',' + Math.round(m.top)))
              add('canvas-label-on-mark', c, union([A.v, m]), A.it.text, `Canvas label "${A.it.text}" sits on a dot/badge (${Math.round((m.right - m.left) / Z)} px, ${M.it.src}) in ${cname}.`, { src: A.it.src });
          }
          const box = deflate(A.v, 1);
          if (box.right <= box.left || box.bottom <= box.top) continue;
          for (const S of segs) {
            if (under(S)) continue;
            const x0 = cr.left + S.xy[0] * k;
            const y0 = cr.top + S.xy[1] * k;
            const x1 = cr.left + S.xy[2] * k;
            const y1 = cr.top + S.xy[3] * k;
            if (segHitsRect(x0, y0, x1, y1, box) && once('ls' + A.it.text)) {
              add('canvas-label-on-line', c, A.v, A.it.text, `A line crosses the canvas label "${A.it.text}" in ${cname} (${S.it.src}).`, { src: A.it.src, seg: [x0, y0, x1, y1].map(Math.round) });
              break;
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------------------------------ title bar
    // TITLEBAR-SPEC section 11.  Chromium computes -webkit-app-region (drag / no-drag / none) outside Electron too, so
    // the browser audit sees the drag regions the desktop app will have.  Each check is its own function.
    const appRegion = (el) => {
      const s = cs(el);
      return s.webkitAppRegion || s.appRegion || s.getPropertyValue('-webkit-app-region') || s.getPropertyValue('app-region') || '';
    };
    const sidesOver = (r, box) =>
      Object.entries({ left: box.left - r.left, right: r.right - box.right, top: box.top - r.top, bottom: r.bottom - box.bottom })
        .filter(([, v]) => v > 0.5)
        .map(([k, v]) => `${k} ${Math.round(v / Z)} px`);
    const overlapPx = (a, b) => {
      const x = inter(a, b);
      return x.right - x.left > 0.5 && x.bottom - x.top > 0.5 ? x : null;
    };

    /** Every control inside the bar must compute no-drag, or a click on it drags the window. */
    function checkTitlebarNoDrag(bar) {
      const CTRL = 'button, input, select, textarea, a[href], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [tabindex]';
      for (const el of bar.querySelectorAll(CTRL)) {
        if (!allSet.has(el) || ignored(el) || el.closest('.tb-measure')) continue;
        const v = appRegion(el);
        if (v === 'no-drag') continue;
        add('titlebar-drag', el, R(el), labelOf(el), `A title bar control computes -webkit-app-region: ${v || 'none'}, not no-drag: in the desktop app a click on it would drag the window (titlebar.css).`, { region: v });
      }
    }

    /**
     * The region that takes an element's clicks in Electron: its own app-region, or else that of its nearest ancestor
     * that sets one.  app-region is not inherited, but a no-drag box covers its children, so an item of a `.menu`
     * popover computes none and is still clickable.
     */
    const effectiveRegion = (el) => {
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const v = appRegion(n);
        if (v && v !== 'none') return v;
      }
      return appRegion(el);
    };

    /** Anything interactive drawn over the bar from outside it (a popover clamped to the top) must be no-drag too. */
    function checkTitlebarOutsideNoDrag(bar) {
      const br = R(bar);
      const INTERACTIVE =
        'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=switch], [role=radio], [role=slider], [tabindex]:not([tabindex="-1"])';
      for (const el of all) {
        if (bar.contains(el) || ignored(el) || srOnly(el) || !el.matches(INTERACTIVE)) continue;
        const x = overlapPx(inter(R(el), clipFor(el)), br);
        if (!x) continue;
        const v = effectiveRegion(el);
        if (v === 'no-drag') continue;
        add('titlebar-drag-outside', el, x, labelOf(el), `An interactive element outside the title bar covers it by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px, and neither it nor a box around it computes -webkit-app-region: no-drag (${v || 'none'}): in the desktop app the bar's drag region would take its clicks. Give it no-drag, or keep it below the bar (--titlebar-offset).`, { region: v });
      }
    }

    /** Nothing in the bar is cut or runs out of it; the center keeps clear of both clusters and the reserve. */
    function checkTitlebarFit(bar) {
      const br = R(bar);
      if (bar.scrollWidth > bar.clientWidth + 1)
        add('titlebar-clip', bar, br, 'Title bar', `The title bar's content is wider than the bar: ${bar.scrollWidth} px in ${bar.clientWidth} px (CSS px).`, { scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth });
      const flagged = new Set();
      for (const el of bar.querySelectorAll('*')) {
        if (!allSet.has(el) || ignored(el) || el.ownerSVGElement || el.closest('.tb-measure, [role=menu], .menu, [role=tooltip], [aria-modal="true"]')) continue;
        if (flagged.has(el.parentElement)) {
          flagged.add(el);
          continue;
        }
        const sides = sidesOver(R(el), br);
        if (!sides.length) continue;
        flagged.add(el);
        add('titlebar-clip', el, inter(R(el), VIEW), labelOf(el), `Runs outside the title bar (${sides.join(', ')}).`);
      }
      const center = bar.querySelector(':scope > .tb-center');
      const reserveW = px(cs(bar).paddingRight) * Z;
      const reserve = reserveW > 0.5 ? { left: br.right - reserveW, right: br.right, top: br.top, bottom: br.bottom } : null;
      const parts = [
        ['the menus', bar.querySelector(':scope > .tb-left')],
        ['the quick actions', bar.querySelector(':scope > .tb-actions')],
      ].filter(([, el]) => el && allSet.has(el));
      if (center && allSet.has(center)) {
        const cr = R(center);
        for (const [name, el] of parts) {
          const x = overlapPx(cr, R(el));
          if (x) add('titlebar-overlap', center, x, labelOf(center), `The centered title runs into ${name} by ${Math.round((x.right - x.left) / Z)} px (CSS px).`, { other: sel(el) });
        }
        const x = reserve && overlapPx(cr, reserve);
        if (x) add('titlebar-overlap', center, x, labelOf(center), `The centered title runs into the caption-button reserve by ${Math.round((x.right - x.left) / Z)} px (CSS px).`);
      }
      const actions = parts.find(([name]) => name === 'the quick actions')?.[1];
      const ax = actions && reserve && overlapPx(R(actions), reserve);
      if (ax) add('titlebar-overlap', actions, ax, labelOf(actions), `The quick actions run into the caption-button reserve by ${Math.round((ax.right - ax.left) / Z)} px (CSS px).`);
    }

    /** The bar is exactly --titlebar-h tall (within 0.5 px), and --titlebar-h is never under 40. */
    function checkTitlebarHeight(bar) {
      const raw = (cs(bar).getPropertyValue('--titlebar-h') || getComputedStyle(document.documentElement).getPropertyValue('--titlebar-h')).trim();
      const want = /^-?[\d.]+px$/.test(raw) ? parseFloat(raw) : NaN;
      const have = R(bar).height / Z;
      if (!Number.isFinite(want)) {
        add('titlebar-height', bar, R(bar), 'Title bar', `--titlebar-h is not a px length ("${raw || 'unset'}"); the bar is ${Math.round(have * 10) / 10} px tall.`, { raw });
        return;
      }
      if (Math.abs(have - want) > 0.5)
        add('titlebar-height', bar, R(bar), 'Title bar', `The title bar is ${Math.round(have * 10) / 10} px tall, but --titlebar-h is ${want} px (CSS px; within 0.5 px expected).`, { have, want });
      if (want < 40 - 1e-6) add('titlebar-height', bar, R(bar), 'Title bar', `--titlebar-h is ${want} px, under the 40 px minimum.`, { want });
    }

    /**
     * The Dashboard tab-strip tools (TITLEBAR-SPEC 4.3) sit on --tabstrip-bg, which follows the team color: nothing is
     * cut, text is 4.5:1, and icons, borders, the switch track and thumb (on, off, and paused), the pressed fill, and the
     * focus ring color are 3:1.  Disabled controls are exempt (WCAG).
     */
    function checkTabstripTools() {
      for (const group of document.querySelectorAll('.dash-strip-tools')) {
        if (!allSet.has(group) || ignored(group) || covered(group)) continue;
        const strip = group.closest('.dash-strip') || group.parentElement;
        const stripBg = bgOf(strip);
        const level = group.getAttribute('data-level') ?? '?';
        // cut: the group's content wider than the group, or a tool outside what the group and the strip show
        if (group.scrollWidth > group.clientWidth + 1)
          add('tabstrip-tool-clip', group, R(group), labelOf(group), `The tab-strip tools need ${group.scrollWidth} px in ${group.clientWidth} px at level ${level} (CSS px).`, { level });
        const shown = inter(textClip(group), paddingBox(strip));
        for (const tool of group.querySelectorAll(':scope > *, :scope > * > *')) {
          if (!allSet.has(tool) || ignored(tool) || srOnly(tool)) continue;
          const sides = sidesOver(R(tool), shown);
          if (sides.length) add('tabstrip-tool-clip', tool, inter(R(tool), VIEW), labelOf(tool), `A tab-strip tool is cut at level ${level} (${sides.join(', ')}).`, { level });
        }
        const low = (el, rect, what, fg, bg, need, extra = {}) => {
          if (!fg || !bg || fg[3] < 0.05) return;
          const f = over(fg, bg);
          const r = ratio(f, bg);
          if (r + 0.005 < need)
            add('tabstrip-tool-contrast', el, rect, labelOf(el) || what, `${what} ${hex(f)} on ${hex(bg)} is ${r.toFixed(2)}:1 (needs ${need}:1) at level ${level}.`, { ratio: Math.round(r * 100) / 100, what, ...extra });
        };
        const off = (el) => !!el.closest(':disabled, [aria-disabled="true"], .disabled');
        // text
        for (const t of texts) {
          if (!group.contains(t.el) || srOnly(t.el) || inkless(t.el) || off(t.el)) continue;
          low(t.el, t.box, `Text "${t.text.slice(0, 30)}"`, rgba(cs(t.el).color), bgOf(t.el), 4.5);
        }
        // icons: the stroke (or fill) of the first drawn shape
        for (const svg of group.querySelectorAll('svg')) {
          if (!allSet.has(svg) || off(svg)) continue;
          const shape = svg.querySelector('path, circle, rect, line, polyline, polygon, ellipse') || svg;
          const ss = getComputedStyle(shape);
          const paint = ss.stroke && ss.stroke !== 'none' ? ss.stroke : ss.fill && ss.fill !== 'none' ? ss.fill : ss.color;
          low(svg, R(svg), 'Icon', rgba(paint), bgOf(svg.parentElement), 3);
        }
        // buttons: a visible border, and the pressed fill
        for (const b of group.querySelectorAll('button, [role=button]')) {
          if (!allSet.has(b) || off(b)) continue;
          const s = cs(b);
          const behind = bgOf(b.parentElement);
          const border = rgba(s.borderTopColor);
          const fill = rgba(s.backgroundColor);
          if (px(s.borderTopWidth) > 0 && border[3] > 0.05 && !(fill[3] > 0.95 && hex(border) === hex(fill))) low(b, R(b), 'Button border', border, behind, 3);
          if (b.getAttribute('aria-pressed') === 'true' && fill[3] > 0.05) low(b, R(b), 'Pressed fill', fill, behind, 3);
        }
        // switches: the track (its border when off, its fill when on or paused) and the thumb on the track
        for (const track of group.querySelectorAll('.switch-track')) {
          if (!allSet.has(track) || off(track)) continue;
          const s = cs(track);
          const behind = bgOf(track.parentElement);
          const fill = rgba(s.backgroundColor);
          const on = fill[3] > 0.05;
          if (on) low(track, R(track), 'Switch track', fill, behind, 3);
          else if (px(s.borderTopWidth) > 0) low(track, R(track), 'Switch track border', rgba(s.borderTopColor), behind, 3);
          const thumb = getComputedStyle(track, '::after');
          if (thumb.content !== 'none' && behind) low(track, R(track), `Switch thumb (${on ? 'on' : 'off'})`, rgba(thumb.backgroundColor), on ? over(fill, behind) : behind, 3);
        }
        // the focus ring: a gap of the strip, then --tabstrip-tool-ring (dashboard.css .dash-stool:focus-visible);
        // --card-head-text on a build from before that token
        const ringVar = cs(group).getPropertyValue('--tabstrip-tool-ring').trim() ? '--tabstrip-tool-ring' : '--card-head-text';
        const ring = cs(group).getPropertyValue(ringVar).trim();
        if (ring && stripBg) low(group, R(group), `Focus ring (${ringVar})`, rgba(ring), stripBg, 3);
      }
    }

    /**
     * Alliance marks are never color alone (FRC plan P17; the shipped form is the 1.9.6 alliance chip: the alliance
     * color, a glyph that differs in shape, and the word).  A mark is an element with data-alliance="red" or "blue", or
     * one whose classes hold an "alliance" class and a red or blue class (connbar-alliance red, rs-alliance blue,
     * ab-alliance-red).  Only the outermost mark is judged (a swatch inside a labeled button is part of the button).
     * It passes when it shows the word ("Red" or "Blue"), or a glyph ([data-alliance-glyph]) with the word in its
     * accessible name (the chip's icon-only form); otherwise it is alliance-color-only.
     */
    function checkAllianceMarks() {
      const markColor = (el) => {
        const a = el.getAttribute('data-alliance');
        if (a === 'red' || a === 'blue') return a;
        if (!el.classList || ![...el.classList].some((c) => /alliance/i.test(c))) return null;
        for (const c of el.classList) {
          const m = /(?:^|-)(red|blue)$/i.exec(c);
          if (m) return m[1].toLowerCase();
        }
        return null;
      };
      for (const el of all) {
        const color = markColor(el);
        if (!color || ignored(el)) continue;
        let outer = true;
        for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
          if (markColor(up)) {
            outer = false;
            break;
          }
        }
        if (!outer) continue;
        const word = color === 'red' ? /\bred\b/i : /\bblue\b/i;
        const shown = texts.some((t) => el.contains(t.el) && !srOnly(t.el) && !inkless(t.el) && word.test(t.text));
        if (shown) continue;
        const glyph = (el.hasAttribute('data-alliance-glyph') ? [el] : [...el.querySelectorAll('[data-alliance-glyph]')]).some((g) => allSet.has(g));
        const name = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.textContent || ''}`;
        if (glyph && word.test(name)) continue;
        const Word = color === 'red' ? 'Red' : 'Blue';
        add(
          'alliance-color-only',
          el,
          R(el),
          labelOf(el) || `${Word} alliance mark`,
          glyph
            ? `A ${color} alliance mark shows a glyph but "${Word}" is in neither its text nor its accessible name.`
            : `A ${color} alliance mark is color only: show the word "${Word}", or a glyph (data-alliance-glyph) with "${Word}" in its accessible name.`,
          { alliance: color, glyph },
        );
      }
    }

    {
      const bar = document.querySelector('.titlebar');
      if (bar && allSet.has(bar) && !ignored(bar)) {
        // only when the browser computes app-region at all (body is 'none' then)
        if (appRegion(document.body)) {
          checkTitlebarNoDrag(bar);
          checkTitlebarOutsideNoDrag(bar);
        }
        checkTitlebarFit(bar);
        checkTitlebarHeight(bar);
      }
      checkTabstripTools();
      checkAllianceMarks();
    }

    stats.ms = Math.round(performance.now() - t0);
    stats.zoom = Z;
    return { findings, stats };
  }

  /** The part of a segment inside the box [left, top, right, bottom] (Liang-Barsky), or null when none of it is. */
  function clipSegment(x0, y0, x1, y1, box) {
    let t0 = 0;
    let t1 = 1;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const p = [-dx, dx, -dy, dy];
    const q = [x0 - box[0], box[2] - x0, y0 - box[1], box[3] - y0];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return null;
      }
    }
    return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
  }

  function segHitsRect(x0, y0, x1, y1, r) {
    // Liang-Barsky clip
    let t0 = 0;
    let t1 = 1;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const p = [-dx, dx, -dy, dy];
    const q = [x0 - r.left, r.right - x0, y0 - r.top, r.bottom - y0];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return false;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return false;
      }
    }
    return true;
  }

  function outline(findings) {
    clearOutline();
    const Z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const host = document.createElement('div');
    host.id = OVERLAY_ID;
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:2147483647;zoom:${1 / Z};`;
    const COLORS = { 3: '#ff1f4b', 2: '#ff9f1a', 1: '#1fa3ff' };
    findings.forEach((f, i) => {
      if (!f.rect) return;
      const c = COLORS[f.sev] || '#1fa3ff';
      const b = document.createElement('div');
      b.style.cssText = `position:absolute;left:${f.rect.x - 2}px;top:${f.rect.y - 2}px;width:${f.rect.w + 4}px;height:${f.rect.h + 4}px;outline:2px solid ${c};outline-offset:0;background:${c}14;box-sizing:border-box;`;
      const tag = document.createElement('div');
      tag.textContent = String(i + 1);
      tag.style.cssText = `position:absolute;left:-2px;top:-15px;font:700 10px/13px system-ui,sans-serif;color:#fff;background:${c};padding:0 3px;border-radius:3px;`;
      b.appendChild(tag);
      host.appendChild(b);
    });
    document.documentElement.appendChild(host);
  }

  function clearOutline() {
    document.getElementById(OVERLAY_ID)?.remove();
  }

  window.__uiAudit = { run, outline, clearOutline };
})();
