// text-overlap: two text runs drawn on top of each other.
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
      // Rows of one paragraph with tight lines (the message line): the font boxes touch by up to 3 px, the letters do not.
      const rows = ea.parentElement === eb.parentElement && [ea, eb].every((e) => cs(e).display === 'inline' && cs(e).position === 'static');
      let hit = null;
      for (const la of A.lines) {
        for (const lb of B.lines) {
          const x = inter(la, lb);
          if (x.right - x.left > 2 && x.bottom - x.top > (rows ? 3.5 : 2)) {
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
