// chip-overlap.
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
