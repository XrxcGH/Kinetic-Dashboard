// tabstrip-tool-clip, tabstrip-tool-contrast (frame.js calls this).
/**
 * The Dashboard tab-strip tools sit on --tabstrip-bg, which follows the team color: nothing is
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
