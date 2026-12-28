// toast-covers, toast-lane-tall: toasts over content, and a toast lane taller than the page area it leaves.
//
// Toasts and tips have a lane of their own above the status bar (components/toast.tsx); the page area gets shorter
// while one shows (while an OpMode is on, one toast lies in the status bar instead).  A toast (or a toast container with something drawn in it) whose box meets a card (.wf), a
// panel (.panel), a canvas (the field, a graph), or a dialog (the lane is layered above the backdrop, so a dialog
// must keep clear of it: --toast-clear in theme.css) hides what is under it, however it got there.  One finding per
// toast and covered element; a canvas inside a covered card or dialog is not repeated.
{
  // A container (.toast-stack, .toast-lane) is judged by the toasts drawn in it, so an empty one never counts.
  const toastBoxes = [...document.querySelectorAll('.toast, [data-toast]')].filter((el) => !ignored(el) && visible(el) && !el.classList.contains('leaving'));
  if (toastBoxes.length) {
    const targets = [...document.querySelectorAll('.wf, .panel, canvas, [aria-modal="true"]')].filter((el) => {
      if (ignored(el) || !visible(el) || el.closest('.toast, .toast-stack, .toast-lane, [data-toast]')) return false;
      const r = R(el);
      return r.width / Z >= 24 && r.height / Z >= 24;
    });
    // The lane pushes the page area up by its height, so a lane taller than the page area it leaves hides most of
    // the page (two wide toasts stacked in a short window, say).  The stack's own height is the lane's final height,
    // so a lane still opening is judged by where it will end up.
    const lane = document.querySelector('.toast-lane');
    const stack = lane && lane.querySelector('.toast-stack');
    const wrap = document.querySelector('.page-wrap');
    if (lane && stack && wrap && !ignored(lane)) {
      const laneNow = R(lane).height / Z;
      const laneH = R(stack).height / Z;
      const pageH = R(wrap).height / Z - Math.max(0, laneH - laneNow);
      if (laneH > pageH) {
        const n = toastBoxes.filter((t) => stack.contains(t)).length;
        add('toast-lane-tall', stack, R(stack), `${n} toast${n === 1 ? '' : 's'}`, `The toast lane is taller than the page area it leaves: ${Math.round(laneH)} px of toasts (${n}) against ${Math.round(Math.max(0, pageH))} px of page (CSS px, ${Math.round(VH / Z)} px window). Let toasts share a row, shorten them, or show fewer at once in a short window (components/toast.tsx, .toast-stack in theme.css).`);
      }
    }
    for (const toast of toastBoxes) {
      const tr = inter(R(toast), clipFor(toast));
      if (empty(tr)) continue;
      // A toast under a full-window layer drawn above it (the run view, .ro-full) is hidden, not covering: it
      // shows when that layer closes.  Judge it by what is on top at five points inside it.
      const pts = [[0.5, 0.5], [0.15, 0.25], [0.85, 0.25], [0.15, 0.75], [0.85, 0.75]];
      const onTop = pts.some(([fx, fy]) => {
        const hit = document.elementFromPoint(tr.left + (tr.right - tr.left) * fx, tr.top + (tr.bottom - tr.top) * fy);
        return !!hit && toast.contains(hit);
      });
      if (!onTop) continue;
      const hits = [];
      for (const el of targets) {
        if (el.contains(toast)) continue;
        const x = inter(tr, inter(R(el), clipFor(el)));
        if ((x.right - x.left) / Z > 2 && (x.bottom - x.top) / Z > 2) hits.push({ el, x });
      }
      const top = hits.filter((h) => !hits.some((o) => o !== h && o.el.contains(h.el)));
      // The toast's visible words (its title and message, not the screen-reader prefix or the close button).
      const body = toast.querySelector('.toast-body') || toast;
      const words = [];
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement.closest('.sr-only, button')) words.push(n.textContent);
      const tText = words.join(' ').replace(/\s+/g, ' ').trim();
      for (const { el, x } of top) {
        const what = el.tagName === 'CANVAS' ? 'canvas' : el.classList.contains('wf') ? 'card' : el.getAttribute('aria-modal') === 'true' ? 'dialog' : 'panel';
        add('toast-covers', el, x, `${tText.slice(0, 60)} ⟂ ${sel(el).split(' > ').pop()}`, `A toast covers a ${what}: "${tText.slice(0, 60)}" (${sel(toast).split(' > ').pop()}) is drawn over ${sel(el).split(' > ').pop()}${contextOf(el) ? ` ("${contextOf(el)}")` : ''} by ${Math.round((x.right - x.left) / Z)}x${Math.round((x.bottom - x.top) / Z)} px (CSS px). Toasts belong in the toast lane above the status bar, which pushes the page up while it shows.`, {
          toast: sel(toast),
        });
      }
    }
  }
}
