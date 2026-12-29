// The frame of the UI audit's in-page checks.  index.mjs puts each part file in place of its "@part" line, in this order,
// and browser.mjs evaluates the joined source in the page, which defines
// window.__uiAudit = { run(opts), outline(findings), clearOutline() }.  run() returns { findings, stats }.
//
// Coordinates: getBoundingClientRect / Range rects are VISUAL px (they include the CSS zoom the browser build uses for
// the UI scale); computed styles, clientWidth, and scrollWidth are CSS px.  Z (the zoom on <html>) converts between
// them.  Every rect in a finding is visual px in the viewport, so it can be outlined on a screenshot.  Inside the
// Dashboard's scaled grid (Fit to window, data-fit-scale) the rects also carry that scale: the clip, spacing, alignment,
// icon, and canvas label spacing checks measure there in layout px with zAt(el) (Z times the scale); target-small and
// canvas-label-small stay in screen px, since what they judge is the size the user sees.
//
// Checks (ids used in the report; README.md describes each one):
//   clip-text, clip-text-allowed   text cut by an overflow:hidden/clip ancestor, or ellipsized
//   clip-element                   a control or box cut by an overflow:hidden ancestor
//   page-hscroll, viewport-overflow, card-overflow, hscroll
//   text-overlap                   two text runs drawn on top of each other
//   chip-overlap                   badges, chips, or buttons that run into each other
//   toast-covers                   a toast drawn over a card, a panel, a canvas, or a dialog (toasts belong in their lane)
//   toast-lane-tall                the open toast lane is taller than the page area it leaves
//   padding-asym, padding-small, padding-asym-v, gap-uneven, icon-misalign
//   align-inconsistent             one row of a card is centered while its siblings are left-aligned, or the reverse
//                                  (a painted button that fills its row counts as full width, not as centered)
//   font-small, target-small, contrast
//   canvas-label-overlap, canvas-label-crowded, canvas-label-hidden, canvas-label-on-mark, canvas-label-on-line,
//   canvas-label-outside, canvas-label-small
//   titlebar-drag                  a control in .titlebar that does not compute -webkit-app-region: no-drag
//   titlebar-drag-outside          an interactive element over .titlebar (not in it) not no-drag, itself or by a box around it
//   titlebar-clip, titlebar-overlap  .titlebar content cut or running out of the bar; the center over a cluster or
//                                  the caption-button reserve (the quick actions over the reserve too)
//   titlebar-height                .titlebar height is not --titlebar-h (within 0.5 px), or --titlebar-h is under 40
//   tabstrip-tool-clip, tabstrip-tool-contrast  the Dashboard tab-strip tools: cut, or text under 4.5:1 and icons,
//                                  borders, switch tracks and thumbs, pressed fills, and the focus ring under 3:1

// @part canvas-clips.js

(() => {
  // @part severity.js

  const OVERLAY_ID = '__kinetic_audit_overlay';
  /** Canvas labels whose glyphs are closer than this (CSS px) are reported as crowded. */
  const CROWD_PX = 3;
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'OPTGROUP', 'TITLE', 'HEAD', 'META', 'LINK']);
  const NON_BOX_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'svg', 'SVG', 'IMG', 'CANVAS', 'VIDEO', 'IFRAME', 'SPAN', 'KBD', 'CODE', 'TD', 'TH', 'TR', 'LI', 'UL', 'OL']);

  function run(opts = {}) {
    const t0 = performance.now();
    const Z = parseFloat(getComputedStyle(document.documentElement).zoom) || parseFloat(document.documentElement.style.zoom) || 1;
    const VW = window.innerWidth;
    const VH = window.innerHeight;
    const VIEW = { left: 0, top: 0, right: VW, bottom: VH };
    const findings = [];
    const stats = { elements: 0, textNodes: 0, boxes: 0, canvases: 0, canvasItems: 0 };

    // @part helpers.js
    // @part colors.js
    // @part collect.js
    // @part clipped-text.js
    // @part overflow.js
    // @part popovers.js
    // @part text-overlap.js
    // @part toasts.js
    // @part chip-overlap.js
    // @part ink.js
    // @part spacing.js
    // @part font-contrast.js
    // @part target-size.js
    // @part canvas-labels.js
    // @part title-bar.js
    // @part tab-strip.js

    {
      const bar = document.querySelector('.titlebar');
      if (bar && allSet.has(bar) && !ignored(bar)) {
        // only when the browser computes app-region at all (body is 'none' then)
        if (appRegion(document.body)) {
          checkTitlebarNoDrag(bar);
          checkTitlebarOutsideNoDrag(bar);
        }
        checkTitlebarFit(bar);
        checkTitlebarHeight(bar);
      }
      checkTabstripTools();
    }

    stats.ms = Math.round(performance.now() - t0);
    stats.zoom = Z;
    return { findings, stats };
  }

  // @part segments.js
  // @part outline.js

  window.__uiAudit = { run, outline, clearOutline };
})();
