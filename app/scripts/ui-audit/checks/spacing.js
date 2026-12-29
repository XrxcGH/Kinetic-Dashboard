// padding-asym, padding-asym-v, padding-small, gap-uneven, align-inconsistent (each box in turn), and icon-misalign.
{
  for (const b of boxes) {
    if (covered(b) || b.ownerSVGElement) continue;
    // layout px inside a scaled Dashboard grid (zAt): every row of a box shares its Fit to window scale
    const Z = zAt(b);
    const s = cs(b);
    const kids = inFlowKids(b);
    if (!kids.length) continue;
    const inner = paddingBox(b);
    const U = union(kids.map((k) => R(k)));
    if (!U) continue;
    // All four sides are measured to the box's own text as well as to its children: in a log line ("<time> ! [src]"
    // spans, then the message as plain text), the message is content, not padding.
    const UV = union([U, ...(ownTextBoxes.get(b) ?? [])]);
    // When that inline content wraps, its lines are line boxes that span the content box: where a line breaks is
    // not padding, so the ragged side (the right of left-aligned text, the left of right-aligned text) is measured
    // to the content edge, the way a block child is measured by its box and not by its last word.  The text's own
    // extent is left out on that side: a space where a pre-wrap line breaks hangs past the content edge.
    const UH = { left: UV.left, right: UV.right };
    if (inlineWraps(b, kids)) {
      const align = s.textAlign;
      if (align === 'right' || align === 'end') UH.left = Math.min(U.left, inner.left + px(s.paddingLeft) * Z);
      else if (align !== 'center') UH.right = Math.max(U.right, inner.right - px(s.paddingRight) * Z);
    }
    const L = (UH.left - inner.left) / Z;
    // The box's own scrollbar (or its stable gutter) takes room at the right that is not padding.
    const bar = scrolls(s.overflowY) ? Math.max(0, b.offsetWidth - b.clientWidth - px(s.borderLeftWidth) - px(s.borderRightWidth)) : 0;
    const Rt = (inner.right - UH.right) / Z - bar;
    const T = (UV.top - inner.top) / Z;
    const Bt = (inner.bottom - UV.bottom) / Z;
    const scrollY = scrolls(s.overflowY) && b.scrollHeight > b.clientHeight + 1;
    const name = labelOf(b).slice(0, 60);
    const data = { padding: { left: Math.round(L), right: Math.round(Rt), top: Math.round(T), bottom: Math.round(Bt) } };
    // a side at 0 is a full-bleed child (a header bar, a divider): not padding
    // An icon button on the tighter side (a close ×, a settings gear in a panel head) carries its own inner space:
    // its glyph lines up optically, so a smaller box inset there is on purpose.
    const tightLeft = L < Rt;
    const edgeX = tightLeft ? UH.left : UH.right;
    const iconButtonAtEdge = [...b.querySelectorAll('button, [role=button], a[href]')].some((x) => {
      if (!allSet.has(x)) return false;
      const xr = R(x);
      return xr.width / Z <= 44 && xr.height / Z <= 44 && Math.abs((tightLeft ? xr.left : xr.right) - edgeX) <= 2 * Z;
    });
    if (Math.abs(L - Rt) > 4 && Math.max(L, Rt) <= 40 && L > 0.5 && Rt > 0.5 && !iconButtonAtEdge)
      add('padding-asym', b, R(b), name, `Left/right inner padding differ: ${Math.round(L)} px vs ${Math.round(Rt)} px (CSS px).`, data);
    // A scroll box (overflow-y auto / scroll) that fills its card shows its rows from the top; while they are
    // shorter than the box, the room under the last row is unused list space, not bottom padding.
    const listRoom = scrolls(s.overflowY) && Bt > T;
    if (!scrollY && !listRoom && Math.abs(T - Bt) > 6 && Math.max(T, Bt) <= 48 && T > 0.5 && Bt > 0.5 && kids.length > 1)
      add('padding-asym-v', b, R(b), name, `Top/bottom inner padding differ: ${Math.round(T)} px vs ${Math.round(Bt)} px (CSS px).`, data);
    // Padding under 8 px, measured to the ink (menu items and list rows carry their own padding).  A selection item
    // (a menu item, a list option, a tab, a radio, a pill of a segmented control) paints its hover, focus, or
    // selected background inset from its menu or track on purpose: in a menu, list box, tab list, or radio group, or
    // in a track (a short box whose in-flow children are two or more such items or buttons on one row), the item
    // counts by its text and icons, not by that highlight.
    const ITEM = '[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=tab], [role=radio]';
    const kidTops = kids.map((k) => R(k).top);
    const track = kids.length >= 2 && R(b).height / Z <= 56 && kids.every((k) => k.matches(`button, ${ITEM}`)) && Math.max(...kidTops) - Math.min(...kidTops) <= 2 * Z;
    const chooser = track || b.matches('[role=menu], [role=listbox], [role=tablist], [role=radiogroup], .menu');
    const contentInk = (k) => {
      const rs = [];
      for (const t of texts) if (k === t.el || k.contains(t.el)) rs.push(shownBox(t, k));
      for (const d of k.querySelectorAll('*')) if (allSet.has(d) && !d.ownerSVGElement && (REPLACED.has(d.tagName) || hasPaint(d))) rs.push(R(d));
      return union(rs) || inkOf(k);
    };
    const ink = union(kids.map((k) => (chooser && k.matches(`button, ${ITEM}`) ? contentInk(k) : inkOf(k))));
    if (ink) {
      const iL = (ink.left - inner.left) / Z;
      const iR = (inner.right - ink.right) / Z;
      const iT = (ink.top - inner.top) / Z;
      const iB = (inner.bottom - ink.bottom) / Z;
      const sides = [
        ['left', iL],
        ['right', iR],
        ['top', scrollY ? 99 : iT],
        ['bottom', scrollY ? 99 : iB],
      ].filter(([, v]) => v > 0.5 && v < 7.5);
      if (sides.length) add('padding-small', b, R(b), name, `Content sits under 8 px from the edge: ${sides.map(([k, v]) => `${k} ${Math.round(v)} px`).join(', ')} (CSS px).`, { ...data, ink: { left: Math.round(iL), right: Math.round(iR), top: Math.round(iT), bottom: Math.round(iB) } });
    }
    // vertical rhythm and left alignment of the card's rows
    // Header and footer bars bound the card; the rhythm is about the rows between them.  Only the first and last
    // rows can be such bars: a heading in the middle of the card (a section title over its group) is a row, so the
    // gap before it is measured to it, and the gap after it is left out as a label's.
    const EDGE = /(^|[-_ ])(head|header|title|actions|foot|footer|toolbar)([-_ ]|$)/i;
    const edgeRow = (r) => /^(HEADER|FOOTER)$/.test(r.tagName) || EDGE.test(typeof r.className === 'string' ? r.className : '');
    const rows = overlayish(b) ? [] : rowsOf(b).filter((r) => allSet.has(r) && r !== b).sort((a, c) => R(a).top - R(c).top);
    while (rows.length && edgeRow(rows[0])) rows.shift();
    while (rows.length && edgeRow(rows[rows.length - 1])) rows.pop();
    if (rows.length >= 3 && !scrollY) {
      const rr = rows.map((r) => ({ r, box: R(r) })).sort((a, c) => a.box.top - c.box.top);
      const gaps = [];
      let ok = true;
      for (let i = 1; i < rr.length; i++) {
        const g = (rr[i].box.top - rr[i - 1].box.bottom) / Z;
        if (g < -1) ok = false;
        gaps.push(Math.round(g));
      }
      // The rhythm is the gaps between groups.  Left out: the gap after a label, heading, or hint (it belongs to the
      // control under it: "STEP 1 · CHOOSE" over its select), rows that touch or nearly touch (a list with
      // dividers, a bar with its scale), and big gaps (a spacer or a footer pushed down on purpose).  A tight gap
      // after a control (a status line jammed 5 px under the buttons while the other groups are 14 px apart) counts.
      const LABELISH = /(^|[-_ ])(label|legend|title|heading|head|caption|eyebrow|kicker|hint|help|desc|sub|note|step-num|overline)([-_ ]|$)/i;
      const labelish = (el) => {
        if (/^(LABEL|LEGEND|H1|H2|H3|H4|H5|H6|DT)$/.test(el.tagName) && !el.querySelector('input, select, textarea, button')) return true;
        const cls = `${typeof el.className === 'string' ? el.className : ''} ${el.id || ''}`;
        if (LABELISH.test(cls)) return true;
        const rr0 = R(el);
        return rr0.height / Z <= 20 && !el.querySelector('button, input, select, textarea, svg, img, canvas') && !el.matches(ATOMIC) && /[\p{L}\p{N}]/u.test(el.textContent || '');
      };
      const inner2 = [];
      for (let i = 1; i < rr.length; i++) {
        const g = gaps[i - 1];
        if (g <= 3 || g > 64 || labelish(rr[i - 1].r)) continue;
        inner2.push(g);
      }
      if (ok && inner2.length >= 2) {
        const min = Math.min(...inner2);
        const max = Math.max(...inner2);
        if (max - min > 6 && max >= 1.5 * min && rows.length >= 4)
          add('gap-uneven', b, R(b), name, `Uneven vertical rhythm between the groups of this card: gaps [${inner2.join(', ')}] px between groups (all row gaps [${gaps.join(', ')}], CSS px).`, {
            gaps,
            rhythm: inner2,
            children: rr.map((x) => (sel(x.r).split(' > ').pop() + ' "' + labelOf(x.r).slice(0, 24) + '"').trim()),
          });
      }
      // Horizontal alignment of the rows: one row centered among left-aligned rows (or the reverse).  Every row is
      // judged inside the frame it sits in.  A painted row (a status box) is judged by its content inside its own
      // padding.  An unpainted row that fills the width its parent gives it (a block row, a stretched flex item) is
      // judged by its ink inside its own border box (its own padding, like a list's indent, still shows where its
      // text sits): the padding of the wrappers around it (a log's 8 px inset) is not centering, and
        // measured against the card a wrapped left-aligned row reads as centered (the same inset on both
      // sides) next to a painted row measured inside its padding.  Other unpainted rows (a block centered by
      // margin: auto, a shrink-wrapped item) are judged by their ink inside the card, where their placement shows.
      // A painted row whose content is placed by data (a meter, a progress bar, a slider track, or a bar whose only
      // children are absolutely positioned, like an aim bar's marker at 50 % + tx) is judged by its own box inside
      // the card.  A painted button that fills the width its parent gives it (a full-width "Hold to run" bar, a block
      // "Continue") spans the row like its siblings do: its label is centered by the button convention, not a row
      // placed in the middle, so it counts as full width.  A painted box that is not a button (a centered status
      // line) and a button that does not fill its row are judged as above.
      const BUTTONISH = 'button, [role=button], input[type=button], input[type=submit], input[type=reset]';
      const contentBox = (el) => {
        const pb = paddingBox(el);
        const st = cs(el);
        return { left: pb.left + px(st.paddingLeft) * Z, right: pb.right - px(st.paddingRight) * Z, top: pb.top, bottom: pb.bottom };
      };
      const bc = contentBox(b);
      // The row's border box spans its parent's content box (clientWidth: without a scrollbar), within 1 CSS px.
      const fillsParent = (el) => {
        const p = el.parentElement;
        if (!p || !p.clientWidth) return false;
        const ps = cs(p);
        const left = paddingBox(p).left + px(ps.paddingLeft) * Z;
        const right = paddingBox(p).left + (p.clientWidth - px(ps.paddingRight)) * Z;
        const r = R(el);
        return Math.abs(r.left - left) <= Z && Math.abs(right - r.right) <= Z;
      };
      const kinds = rr
        .map((x) => {
          let painted = hasPaint(x.r);
          if (painted && x.r.matches(BUTTONISH) && fillsParent(x.r)) return { x, ink: R(x.r), kind: 'full' };
          let placed = false;
          let ink;
          const ownText = [...x.r.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data));
          const placedOnly = [...x.r.children].some((k) => allSet.has(k)) && !inFlowKids(x.r).length && !ownText;
          if (painted && (x.r.matches('[role=meter], [role=progressbar], [role=slider]') || placedOnly)) {
            ink = R(x.r);
            painted = false;
            placed = true;
          } else if (painted) {
            const rs = [...x.r.children].filter((k) => allSet.has(k)).map((k) => inkOf(k));
            for (const t of texts) if (t.el === x.r) rs.push(shownBox(t, x.r));
            ink = union(rs);
          } else ink = inkOf(x.r);
          if (!ink) return null;
          // A list's left padding holds its markers, so its text is judged inside its content box (a wrapped
          // numbered list would otherwise read as centered: 18 px indent on the left, wrap slack on the right).
          const C = painted || x.r.matches('ol, ul') ? contentBox(x.r) : !placed && fillsParent(x.r) ? R(x.r) : bc;
          const lg = (ink.left - C.left) / Z;
          const rg = (C.right - ink.right) / Z;
          const w = (C.right - C.left) / Z;
          if (w <= 0 || (ink.right - ink.left) / Z > w * 0.9) return { x, ink, kind: 'full' };
          // Text set from the left beside a sign (a warning): lines that wrap can end as far from the right edge as they
          // start from the left one.  Only a row that places its content at the left, with text on several lines.
          const rs = cs(x.r);
          const own = texts.filter((s) => x.r.contains(s.el));
          const fromLeft = (rs.display === 'block' || (rs.display === 'flex' && /^(normal|start|left|flex-start)$/.test(rs.justifyContent))) && own.every((s) => /^(start|left|justify)$/.test(cs(s.el).textAlign));
          const wrapped = ink.bottom - ink.top > 2 * px(rs.fontSize) * Z;
          const indented = fromLeft && wrapped && fillsParent(x.r);
          const kind = Math.abs(lg - rg) <= 6 && lg > 12 && !indented ? 'center' : lg <= 4 ? 'left' : rg <= 4 ? 'right' : 'other';
          return { x, ink, kind, lg, rg };
        })
        .filter(Boolean);
      const nLeft = kinds.filter((k) => k.kind === 'left').length;
      const nCenter = kinds.filter((k) => k.kind === 'center').length;
      for (const k of kinds) {
        const odd = (k.kind === 'center' && nLeft >= 2 && nCenter <= Math.max(1, nLeft / 3)) || (k.kind === 'left' && nCenter >= 2 && nLeft <= Math.max(1, nCenter / 3));
        if (!odd) continue;
        add(
          'align-inconsistent',
          k.x.r,
          inter(k.ink, R(b)),
          labelOf(k.x.r).slice(0, 80),
          k.kind === 'center'
            ? `This row is centered (${Math.round(k.lg)} px | ${Math.round(k.rg)} px) while ${nLeft} sibling rows in "${name.slice(0, 40)}" are left-aligned (CSS px).`
            : `This row is left-aligned while ${nCenter} sibling rows in "${name.slice(0, 40)}" are centered.`,
          { kind: k.kind, box: sel(b) },
        );
      }
    }
  }
  // icon + text rows: vertical centers
  const range = document.createRange();
  const directTextBox = (el) => {
    const rs = [];
    for (const n of el.childNodes)
      if (n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data)) {
        range.selectNodeContents(n);
        rs.push(...[...range.getClientRects()].map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })));
      }
    return rs;
  };
  const isIcon = (c) => {
    if (c.tagName === 'svg' || c.tagName === 'SVG' || c.tagName === 'IMG') return true;
    const r = R(c);
    if (r.width > 48 * zAt(c) || r.height > 48 * zAt(c)) return false;
    if ((c.textContent || '').trim().replace(/[^\p{L}\p{N}]/gu, '').length) return false;
    return !!c.querySelector('svg, img') || /icon|chip|dot|glyph/i.test(c.className?.baseVal ?? c.className ?? '');
  };
  for (const el of all) {
    if (ignored(el) || srOnly(el)) continue;
    const s = cs(el);
    const rowFlex = (s.display === 'flex' || s.display === 'inline-flex') && !s.flexDirection.startsWith('column');
    if (!rowFlex) continue;
    const Z = zAt(el); // layout px inside a scaled Dashboard grid
    const kids = [...el.children].filter((c) => allSet.has(c) && cs(c).position !== 'absolute');
    const icon = kids.find(isIcon);
    if (!icon) continue;
    // the text next to the icon: the following text-bearing sibling, or text directly in the row
    let lines = [];
    const idx = kids.indexOf(icon);
    const sib = kids.slice(idx + 1).find((c) => /[\p{L}\p{N}]/u.test(c.textContent || '')) || kids.slice(0, idx).reverse().find((c) => /[\p{L}\p{N}]/u.test(c.textContent || ''));
    if (sib) lines = texts.filter((t) => sib.contains(t.el) || sib === t.el).flatMap((t) => t.lines);
    if (!lines.length) lines = directTextBox(el);
    if (!lines.length) continue;
    const ir = R(icon);
    const ic = (ir.top + ir.bottom) / 2;
    const block = union(lines);
    const first = lines.reduce((a, b) => (b.top < a.top ? b : a));
    const bc = (block.top + block.bottom) / 2;
    const fc = (first.top + first.bottom) / 2;
    const d = Math.min(Math.abs(ic - bc), Math.abs(ic - fc));
    if (d <= 2 * Z) continue;
    // next to a text block much taller than the icon, the icon may sit at the top on purpose: only flag it when it
    // starts above the text or below the first line
    if (block.bottom - block.top > (ir.bottom - ir.top) * 1.3 && ir.top >= block.top - 3 * Z && ir.top <= first.bottom) continue;
    // next to a title and a description (two or more lines), an icon set flush with the top of the text is a
    // deliberate top alignment, not a miss
    const lineTops = new Set(lines.map((l) => Math.round(l.top / (4 * Z))));
    if (lineTops.size >= 2 && Math.abs(ir.top - block.top) <= 3 * Z) continue;
    if (covered(el)) continue;
    add('icon-misalign', el, union([ir, block]), labelOf(el).slice(0, 60), `Icon and text are not centered on each other: centers ${Math.round(d)} px apart (icon ${Math.round(ir.width)}x${Math.round(ir.height)} px, text ${Math.round(block.bottom - block.top)} px tall).`, {
      offset: Math.round(d),
    });
  }
}
