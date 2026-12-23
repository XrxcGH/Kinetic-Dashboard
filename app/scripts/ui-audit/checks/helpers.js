// Geometry, visibility, and naming helpers for every check, and add(), which records a finding.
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
