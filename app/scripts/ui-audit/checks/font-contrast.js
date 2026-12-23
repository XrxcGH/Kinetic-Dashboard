// font-small, contrast.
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
