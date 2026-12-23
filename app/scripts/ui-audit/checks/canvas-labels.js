// canvas-label-*: labels drawn on a 2D canvas (prelude.js records them), against each other, dots, lines, and the edge.
{
  const reg = globalThis.__kineticCanvasText || {};
  for (const c of document.querySelectorAll('canvas[data-audit-id]')) {
    if (!allSet.has(c) && !visible(c)) continue;
    const e = reg[c.dataset.auditId];
    if (!e || !e.items || !e.items.length || !c.width || !c.height) continue;
    stats.canvases++;
    stats.canvasItems += e.items.length;
    const cr = R(c);
    const Z = zAt(c); // visual px per layout px (CSS px), with the Dashboard's Fit to window scale
    const k = cr.width / c.width; // backing px -> visual px
    const kc = (c.clientWidth || cr.width / Z) / c.width; // backing px -> CSS px
    const toV = (it) => ({ left: cr.left + it.x * k, top: cr.top + it.y * k, right: cr.left + (it.x + it.w) * k, bottom: cr.top + (it.y + it.h) * k });
    const items = e.items.map((it, idx) => ({ it, idx, v: it.kind === 'seg' ? null : toV(it) }));
    // labels: semantic (src != probe) win over the generic probe copy of the same draw
    const sem = e.items.filter((i) => i.kind === 'text' && i.src !== 'probe');
    const labels = [];
    for (const L of items) {
      const it = L.it;
      if (it.kind !== 'text') continue;
      if (it.src === 'probe' && sem.some((s) => s.text === it.text && Math.abs(s.x - it.x) < 2 / kc && Math.abs(s.y - it.y) < 2 / kc)) continue;
      if (labels.some((l) => l.it.text === it.text && Math.abs(l.it.x - it.x) < 1 && Math.abs(l.it.y - it.y) < 1)) continue;
      labels.push(L);
    }
    const marks = items.filter(({ it }) => it.kind === 'mark' || (it.kind === 'fill' && it.w * kc <= 26 && it.h * kc <= 26 && it.w * kc >= 2 && it.h * kc >= 2));
    const opaque = items.filter(({ it }) => it.kind === 'fill' && (it.a ?? 0) >= 0.85);
    // Lines as the canvas draws them: each cut to its clip region (__kineticAuditClips), so a chart line clipped at
    // the plot's edge is not seen running under the axis labels outside it.
    const segs = [];
    for (const S of items) {
      if (S.it.kind !== 'seg') continue;
      const c = S.it.clip ? clipSegment(S.it.x, S.it.y, S.it.x2, S.it.y2, S.it.clip) : [S.it.x, S.it.y, S.it.x2, S.it.y2];
      if (c && Math.hypot(c[2] - c[0], c[3] - c[1]) * kc >= 4) segs.push({ ...S, xy: c });
    }
    const cname = (c.getAttribute('aria-label') || contextOf(c) || 'canvas').slice(0, 50);
    const seen = new Set();
    const once = (key) => (seen.has(key) ? false : (seen.add(key), true));
    const deflate = (r, d) => ({ left: r.left + d, top: r.top + d, right: r.right - d, bottom: r.bottom - d });
    const contains = (o, i) => o.left <= i.left + 0.5 && o.top <= i.top + 0.5 && o.right >= i.right - 0.5 && o.bottom >= i.bottom - 0.5;
    // Each label's background: the last opaque fill drawn before it that contains it.  Anything drawn before that
    // background is hidden under it, so it cannot collide with the label.  A label covered by a LATER opaque fill is
    // itself hidden.
    for (const L of labels) {
      L.bg = -1;
      for (const f of opaque) if (f.idx < L.idx && contains(f.v, L.v)) L.bg = Math.max(L.bg, f.idx);
      L.hiddenBy = opaque.find((f) => f.idx > L.idx && area(inter(f.v, L.v)) >= 0.5 * area(L.v)) || null;
      L.covered = covered(c, L.v);
      L.inBadge = items.some((f) => (f.it.kind === 'fill' || f.it.kind === 'mark') && f.v && f.v.right - f.v.left <= 30 * Z && f.v.bottom - f.v.top <= 30 * Z && contains(f.v, L.v));
    }
    const live = labels.filter((L) => !L.covered);
    for (let i = 0; i < live.length; i++) {
      const A = live[i];
      const cssBox = { l: A.it.x * kc, t: A.it.y * kc, r: (A.it.x + A.it.w) * kc, b: (A.it.y + A.it.h) * kc };
      const cw = c.width * kc;
      const ch = c.height * kc;
      if ((cssBox.l < -0.5 || cssBox.t < -0.5 || cssBox.r > cw + 0.5 || cssBox.b > ch + 0.5) && once('out' + A.it.text))
        add('canvas-label-outside', c, inter(A.v, cr), A.it.text, `Canvas label "${A.it.text}" runs outside its canvas (${cname}) and is cut.`, { src: A.it.src });
      // the PNG export dialog's preview is drawn at 0.5x on purpose: its text size is the PNG's, not the screen's
      if (A.it.px && A.it.px * k < 10 - 0.01 && !c.matches('[data-export-preview]') && once('small' + A.it.text))
        add('canvas-label-small', c, A.v, A.it.text, `Canvas label "${A.it.text}" is ${Math.round(A.it.px * k * 10) / 10} px on screen (under 10 px) in ${cname}.`, { src: A.it.src });
      if (A.hiddenBy) {
        if (once('hid' + A.it.text))
          add('canvas-label-hidden', c, A.v, A.it.text, `Canvas label "${A.it.text}" is drawn under an opaque box (${Math.round((A.hiddenBy.v.right - A.hiddenBy.v.left) / Z)}x${Math.round((A.hiddenBy.v.bottom - A.hiddenBy.v.top) / Z)} px) in ${cname}.`, { src: A.it.src });
        continue;
      }
      const under = (X) => X.idx < A.bg; // under this label's own background
      for (let j = i + 1; j < live.length; j++) {
        const B = live[j];
        if (B.hiddenBy || under(B) || A.idx < B.bg) continue;
        const x = inter(deflate(A.v, 0.5), deflate(B.v, 0.5));
        if (x.right - x.left > 1 && x.bottom - x.top > 1) {
          if (once('ll' + [A.it.text, B.it.text].sort().join('|')))
            add('canvas-label-overlap', c, union([A.v, B.v]), `${A.it.text} ⟂ ${B.it.text}`, `Canvas labels collide in ${cname}: "${A.it.text}" and "${B.it.text}" overlap by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px.`, {
              src: [A.it.src, B.it.src],
            });
          continue;
        }
        // Crowded: the glyphs (tight ink boxes) of two labels nearly touch, like "AUDIENCE" running into the "D"
        // column letter.  Lines of one legend or info box share a background and are spaced on purpose.
        // A glyph in its own badge ("S" in a circle) next to its caption is an icon and text pair, spaced on purpose.
        if ((A.bg >= 0 && A.bg === B.bg) || A.inBadge || B.inBadge) continue;
        const dx = Math.max(B.v.left - A.v.right, A.v.left - B.v.right, 0);
        const dy = Math.max(B.v.top - A.v.bottom, A.v.top - B.v.bottom, 0);
        const gap = Math.hypot(dx, dy) / Z;
        // Two labels on one line (they share most of their height) read as one phrase when the space between them
        // is under about one em, like "AUDIENCE" in the row of column letters next to "D".
        const shareLine = dy === 0 && Math.min(A.v.bottom, B.v.bottom) - Math.max(A.v.top, B.v.top) >= 0.5 * Math.min(A.v.bottom - A.v.top, B.v.bottom - B.v.top);
        // A label from another layer that joins a row of labels (a field drawing's "AUDIENCE" in the row of tile
        // letters) needs two em to read as separate.
        const em = (Math.max(A.it.px || 0, B.it.px || 0) * k) / Z;
        const limit = shareLine && em > 0 ? Math.max(CROWD_PX, A.it.src !== B.it.src ? 2 * em : em) : CROWD_PX;
        if (gap < limit && once('lc' + [A.it.text, B.it.text].sort().join('|')))
          add('canvas-label-crowded', c, union([A.v, B.v]), `${A.it.text} ⟂ ${B.it.text}`, `Canvas labels nearly touch in ${cname}: "${A.it.text}" and "${B.it.text}" are ${Math.round(gap * 10) / 10} px apart (under ${Math.round(limit * 10) / 10} px${limit > CROWD_PX ? `, ${A.it.src !== B.it.src ? 'two em for labels of different layers' : 'one em'} on a shared line` : ''}).`, {
            src: [A.it.src, B.it.src],
            gap: Math.round(gap * 10) / 10,
          });
      }
      for (const M of marks) {
        if (under(M)) continue;
        const m = M.v;
        // the label's own badge or pill (contains the label, or drawn just before it under its center and about as
        // big as the label).  A small dot drawn just before a label, in the middle of it (an aim point under
        // "UP 42-45"), is a collision, not a badge.
        if (contains(m, A.v)) continue;
        const acx = (A.v.left + A.v.right) / 2;
        const acy = (A.v.top + A.v.bottom) / 2;
        const badgeSized = m.right - m.left >= (A.v.right - A.v.left) * 0.8 && m.bottom - m.top >= (A.v.bottom - A.v.top) * 0.8;
        if (badgeSized && M.idx < A.idx && A.idx - M.idx <= 4 && acx >= m.left && acx <= m.right && acy >= m.top && acy <= m.bottom) continue;
        const x = inter(deflate(A.v, 0.5), m);
        if (x.right - x.left > 1 && x.bottom - x.top > 1 && once('lm' + A.it.text + '|' + Math.round(m.left) + ',' + Math.round(m.top)))
          add('canvas-label-on-mark', c, union([A.v, m]), A.it.text, `Canvas label "${A.it.text}" sits on a dot/badge (${Math.round((m.right - m.left) / Z)} px, ${M.it.src}) in ${cname}.`, { src: A.it.src });
      }
      const box = deflate(A.v, 1);
      if (box.right <= box.left || box.bottom <= box.top) continue;
      for (const S of segs) {
        if (under(S)) continue;
        const x0 = cr.left + S.xy[0] * k;
        const y0 = cr.top + S.xy[1] * k;
        const x1 = cr.left + S.xy[2] * k;
        const y1 = cr.top + S.xy[3] * k;
        if (segHitsRect(x0, y0, x1, y1, box) && once('ls' + A.it.text)) {
          add('canvas-label-on-line', c, A.v, A.it.text, `A line crosses the canvas label "${A.it.text}" in ${cname} (${S.it.src}).`, { src: A.it.src, seg: [x0, y0, x1, y1].map(Math.round) });
          break;
        }
      }
    }
  }
}
