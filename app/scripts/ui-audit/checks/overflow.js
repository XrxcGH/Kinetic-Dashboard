// page-hscroll, hscroll, viewport-overflow, clip-element, card-overflow: content wider than its place or sticking out
// of it.  Also finds the card and panel boxes (boxes) that spacing.js measures.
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
