// popover-cut and popover-covers.
// An open menu or popover that the page area's edge, the side bar, or the window hides in part: its controls cannot be
// seen, and a click there reaches something else.  (Below the page area's lower edge the page scrolls to it.)
for (const el of all) {
  if (!el.matches('[role="menu"], [role="listbox"], [role="dialog"]:not([aria-modal="true"])') || ignored(el)) continue;
  const { position } = cs(el);
  if (position !== 'absolute' && position !== 'fixed') continue;
  const r = R(el);
  const clip = clipFor(el);
  const nav = document.querySelector('nav.nav');
  const n = nav && !el.contains(nav) && inter(r, R(nav));
  const mid = n && !empty(n) && document.elementFromPoint((n.left + n.right) / 2, (n.top + n.bottom) / 2);
  const cut = Math.max(clip.left - r.left, r.right - clip.right, position === 'fixed' ? Math.max(-r.top, r.bottom - VH) : 0, mid && nav.contains(mid) ? n.right - n.left : 0);
  if (cut / Z > 1.5) add('popover-cut', el, r, el.getAttribute('aria-label') || labelOf(el), `${Math.round(cut / Z)} px (CSS px) of this open menu or popover are hidden at the edge of the page area, the side bar, or the window.`);
  // Over the button that opened it, the second click of a double click lands on one of its items.  data-audit-opener: the
  // button that visitPopups pressed, and its top then; a capture scrolls the page under the open menu.
  for (const b of document.querySelectorAll('[data-audit-opener], :is(.titlebar, .connbar) [aria-haspopup][aria-expanded="true"]')) {
    if (b.dataset.auditOpener && Math.abs(b.dataset.auditOpener - R(b).top) > 1.5) continue;
    const o = !el.contains(b) && !b.contains(el) && inter(r, R(b));
    if (o && Math.min(o.right - o.left, o.bottom - o.top) / Z > 1.5) add('popover-covers', el, r, el.getAttribute('aria-label') || labelOf(el), `This open menu or popover lies over the button that opened it (${labelOf(b)}).`);
  }
}