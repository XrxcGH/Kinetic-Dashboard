// Helpers for spacing.js: the ink of an element, the rows of a card, and each element's own text.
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
 * is above it).  Clips above `stop` (the viewport, the card's own overflow) are left out: they are other checks'
 * business.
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
