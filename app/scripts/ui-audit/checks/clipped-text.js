// clip-text, clip-text-allowed: text cut by a box around it, or ellipsized.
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
