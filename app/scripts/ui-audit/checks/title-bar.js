// titlebar-*: the drag regions, the fit, and the height of the title bar (frame.js calls these).
//
// TITLEBAR-SPEC section 11.  Chromium computes -webkit-app-region (drag / no-drag / none) outside Electron too, so
// the browser audit sees the drag regions the desktop app will have.  Each check is its own function.
const appRegion = (el) => {
  const s = cs(el);
  return s.webkitAppRegion || s.appRegion || s.getPropertyValue('-webkit-app-region') || s.getPropertyValue('app-region') || '';
};
const sidesOver = (r, box) =>
  Object.entries({ left: box.left - r.left, right: r.right - box.right, top: box.top - r.top, bottom: r.bottom - box.bottom })
    .filter(([, v]) => v > 0.5)
    .map(([k, v]) => `${k} ${Math.round(v / Z)} px`);
const overlapPx = (a, b) => {
  const x = inter(a, b);
  return x.right - x.left > 0.5 && x.bottom - x.top > 0.5 ? x : null;
};

/** Every control inside the bar must compute no-drag, or a click on it drags the window. */
function checkTitlebarNoDrag(bar) {
  const CTRL = 'button, input, select, textarea, a[href], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [tabindex]';
  for (const el of bar.querySelectorAll(CTRL)) {
    if (!allSet.has(el) || ignored(el) || el.closest('.tb-measure')) continue;
    const v = appRegion(el);
    if (v === 'no-drag') continue;
    add('titlebar-drag', el, R(el), labelOf(el), `A title bar control computes -webkit-app-region: ${v || 'none'}, not no-drag: in the desktop app a click on it would drag the window (titlebar.css).`, { region: v });
  }
}

/**
 * The region that takes an element's clicks in Electron: its own app-region, or else that of its nearest ancestor
 * that sets one.  app-region is not inherited, but a no-drag box covers its children, so an item of a `.menu`
 * popover computes none and is still clickable.
 */
const effectiveRegion = (el) => {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    const v = appRegion(n);
    if (v && v !== 'none') return v;
  }
  return appRegion(el);
};

/** Anything interactive drawn over the bar from outside it (a popover clamped to the top) must be no-drag too. */
function checkTitlebarOutsideNoDrag(bar) {
  const br = R(bar);
  const INTERACTIVE =
    'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=switch], [role=radio], [role=slider], [tabindex]:not([tabindex="-1"])';
  for (const el of all) {
    if (bar.contains(el) || ignored(el) || srOnly(el) || !el.matches(INTERACTIVE)) continue;
    const x = overlapPx(inter(R(el), clipFor(el)), br);
    if (!x) continue;
    const v = effectiveRegion(el);
    if (v === 'no-drag') continue;
    add('titlebar-drag-outside', el, x, labelOf(el), `An interactive element outside the title bar covers it by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px, and neither it nor a box around it computes -webkit-app-region: no-drag (${v || 'none'}): in the desktop app the bar's drag region would take its clicks. Give it no-drag, or keep it below the bar (--titlebar-offset).`, { region: v });
  }
}

/** Nothing in the bar is cut or runs out of it; the center keeps clear of both clusters and the reserve. */
function checkTitlebarFit(bar) {
  const br = R(bar);
  if (bar.scrollWidth > bar.clientWidth + 1)
    add('titlebar-clip', bar, br, 'Title bar', `The title bar's content is wider than the bar: ${bar.scrollWidth} px in ${bar.clientWidth} px (CSS px).`, { scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth });
  const flagged = new Set();
  for (const el of bar.querySelectorAll('*')) {
    if (!allSet.has(el) || ignored(el) || el.ownerSVGElement || el.closest('.tb-measure, [role=menu], .menu, [role=tooltip], [aria-modal="true"]')) continue;
    if (flagged.has(el.parentElement)) {
      flagged.add(el);
      continue;
    }
    const sides = sidesOver(R(el), br);
    if (!sides.length) continue;
    flagged.add(el);
    add('titlebar-clip', el, inter(R(el), VIEW), labelOf(el), `Runs outside the title bar (${sides.join(', ')}).`);
  }
  const center = bar.querySelector(':scope > .tb-center');
  const reserveW = px(cs(bar).paddingRight) * Z;
  const reserve = reserveW > 0.5 ? { left: br.right - reserveW, right: br.right, top: br.top, bottom: br.bottom } : null;
  const parts = [
    ['the menus', bar.querySelector(':scope > .tb-left')],
    ['the quick actions', bar.querySelector(':scope > .tb-actions')],
  ].filter(([, el]) => el && allSet.has(el));
  if (center && allSet.has(center)) {
    const cr = R(center);
    for (const [name, el] of parts) {
      const x = overlapPx(cr, R(el));
      if (x) add('titlebar-overlap', center, x, labelOf(center), `The centered title runs into ${name} by ${Math.round((x.right - x.left) / Z)} px (CSS px).`, { other: sel(el) });
    }
    const x = reserve && overlapPx(cr, reserve);
    if (x) add('titlebar-overlap', center, x, labelOf(center), `The centered title runs into the caption-button reserve by ${Math.round((x.right - x.left) / Z)} px (CSS px).`);
  }
  const actions = parts.find(([name]) => name === 'the quick actions')?.[1];
  const ax = actions && reserve && overlapPx(R(actions), reserve);
  if (ax) add('titlebar-overlap', actions, ax, labelOf(actions), `The quick actions run into the caption-button reserve by ${Math.round((ax.right - ax.left) / Z)} px (CSS px).`);
}

/** The bar is exactly --titlebar-h tall (within 0.5 px), and --titlebar-h is never under 40. */
function checkTitlebarHeight(bar) {
  const raw = (cs(bar).getPropertyValue('--titlebar-h') || getComputedStyle(document.documentElement).getPropertyValue('--titlebar-h')).trim();
  const want = /^-?[\d.]+px$/.test(raw) ? parseFloat(raw) : NaN;
  const have = R(bar).height / Z;
  if (!Number.isFinite(want)) {
    add('titlebar-height', bar, R(bar), 'Title bar', `--titlebar-h is not a px length ("${raw || 'unset'}"); the bar is ${Math.round(have * 10) / 10} px tall.`, { raw });
    return;
  }
  if (Math.abs(have - want) > 0.5)
    add('titlebar-height', bar, R(bar), 'Title bar', `The title bar is ${Math.round(have * 10) / 10} px tall, but --titlebar-h is ${want} px (CSS px; within 0.5 px expected).`, { have, want });
  if (want < 40 - 1e-6) add('titlebar-height', bar, R(bar), 'Title bar', `--titlebar-h is ${want} px, under the 40 px minimum.`, { want });
}
