// target-small: click targets under 24x24 px with a neighbor too close.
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
